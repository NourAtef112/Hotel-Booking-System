"""
admin_guest_messages.py — Write to a booking's guest. Mounted under /api/admin.

  GET  /bookings/{id}/messages    guests.view      ready texts, and what was sent before
  POST /bookings/{id}/messages    guests.message   send an e-mail, or get a WhatsApp link

Texts and rules are in app/services/guest_messages.py.
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, GuestMessage, User
from app.services import audit_service as audit
from app.services import saved_forms
from app.services import guest_messages as gm
from app.services import mailer
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-guest-messages"])

Language = Literal["en", "ar"]


class MessageText(BaseModel):
    kind: str
    language: Language
    subject: str
    body: str


class SentMessage(BaseModel):
    id: int
    channel: str
    kind: str
    recipient: str
    subject: str | None
    body: str
    status: str  # queued | sent | failed (e-mail), opened (WhatsApp)
    error: str | None
    created_by_name: str | None  # None: sent automatically
    created_at: datetime


class BookingMessages(BaseModel):
    email_ready: bool
    email: str | None
    whatsapp: str | None
    texts: list[MessageText]
    sent: list[SentMessage]


class MessageCreate(BaseModel):
    channel: Literal["email", "whatsapp"]
    kind: str = Field(default="custom", max_length=30)
    subject: str = Field(default="", max_length=200)
    body: str = Field(max_length=4000)
    request_id: saved_forms.RequestId | None = None


class MessageResult(BaseModel):
    message: SentMessage
    link: str | None  # open this for WhatsApp


def _rule(code: str, message: str):
    return errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, message)


def _out(m: GuestMessage, name: str | None) -> SentMessage:
    return SentMessage(id=m.id, channel=m.channel, kind=m.kind, recipient=m.recipient, subject=m.subject, body=m.body,
                       status=m.status, error=m.error, created_by_name=name, created_at=m.created_at)


def _result(m: GuestMessage, name: str | None) -> MessageResult:
    link = gm.whatsapp_link(m.recipient, m.body) if m.channel == "whatsapp" else None
    return MessageResult(message=_out(m, name), link=link)


async def _booking(session: AsyncSession, booking_id: int) -> Booking:
    booking = await gm.load(session, booking_id)
    if booking is None:
        raise errors.booking_not_found(booking_id)
    return booking


@router.get("/bookings/{booking_id}/messages", response_model=BookingMessages,
            dependencies=[Depends(require(Perm.GUESTS_VIEW))])
async def list_messages(booking_id: int, session: AsyncSession = Depends(get_db)) -> BookingMessages:
    booking = await _booking(session, booking_id)
    guest = booking_response(booking)
    rows = (await session.execute(
        select(GuestMessage, User.full_name).outerjoin(User, User.id == GuestMessage.created_by)
        .where(GuestMessage.booking_id == booking_id).order_by(GuestMessage.id.desc())
    )).tuples().all()
    texts = []
    for kind in gm.OFFERED[booking.status]:
        for language in ("en", "ar"):
            subject, body = gm.compose(booking, kind, language)
            texts.append(MessageText(kind=kind, language=language, subject=subject, body=body))
    return BookingMessages(email_ready=mailer.ready(), email=guest.guest_email,
                           whatsapp=gm.whatsapp_number(guest.guest_phone), texts=texts,
                           sent=[_out(m, name) for m, name in rows])


@router.post("/bookings/{booking_id}/messages", response_model=MessageResult, status_code=status.HTTP_201_CREATED)
async def send_message(
    booking_id: int,
    payload: MessageCreate,
    request: Request,
    actor: User = Depends(require(Perm.GUESTS_MESSAGE)),
    session: AsyncSession = Depends(get_db),
) -> MessageResult:
    made = await saved_forms.made(session, "guest_message", payload.request_id, actor.id)
    if made is not None:   # don't write to the guest twice
        earlier = await session.get(GuestMessage, made)
        if earlier is None or earlier.booking_id != booking_id:
            raise errors.booking_not_found(booking_id)
        return _result(earlier, actor.full_name)
    booking = await _booking(session, booking_id)
    guest = booking_response(booking)
    body, subject = payload.body.strip(), " ".join(payload.subject.split())
    if not body:
        raise _rule("MESSAGE_EMPTY", "Write the message first.")
    if payload.channel == "email":
        if not mailer.ready():
            raise _rule("EMAIL_OFF", "E-mail is not set up on this server yet.")
        if not guest.guest_email:
            raise _rule("NO_EMAIL", "This guest has no e-mail address.")
        if not subject:
            raise _rule("SUBJECT_REQUIRED", "Give the e-mail a subject.")
        to, state = guest.guest_email, "queued"
    else:
        number = gm.whatsapp_number(guest.guest_phone)
        if number is None:
            raise _rule("NO_PHONE", "This guest has no phone number WhatsApp can use. Include the country code.")
        to, state, subject = number, "opened", ""

    kind = payload.kind if payload.kind in gm.TEXTS else "custom"
    message = GuestMessage(booking_id=booking_id, channel=payload.channel, kind=kind, recipient=to,
                           subject=subject or None, body=body, status=state, created_by=actor.id)
    session.add(message)
    # The text stays out of the audit log; it is kept with the booking's messages.
    audit.record(session, actor_id=actor.id, action="guest.message", entity="booking", entity_id=booking_id,
                 after={"channel": payload.channel, "message": kind}, request=request)
    await session.flush()
    saved_forms.remember(session, "guest_message", payload.request_id, actor.id, message.id)
    await session.commit()
    await session.refresh(message)
    name = actor.full_name
    if payload.channel == "email":
        await gm.deliver(session, message)
    return _result(message, name)
