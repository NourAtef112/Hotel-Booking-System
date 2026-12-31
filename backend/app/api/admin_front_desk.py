"""
admin_front_desk.py — Today's arrivals and departures, check-in, check-out, no-show.

Mounted under /api/admin. "Today" is the guest house's calendar day
(Africa/Cairo), taken from Postgres so the server's own time zone and any
missing tz package don't matter.

Rules:
  check-in   confirmed booking, on or after its arrival date and before its
             departure date, the room has no guest still checked in and is in
             service. A room that isn't clean or inspected needs
             {"allow_not_ready": true} (the desk confirms "check in anyway").
  check-out  checked-in booking. Leaving early shortens the stay (frees the
             remaining nights and drops them from the price); leaving on the arrival day counts one night.
             The room becomes dirty with a departure clean for today.
             A guest who still owes money needs {"allow_unpaid": true}
             (the desk confirms "check out anyway").
  no-show    confirmed booking, on or after its arrival date.
"""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel
from sqlalchemy import and_, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, Room, User
from app.repositories.admin_repo import AdminRepository
from app.schemas.admin import BookingResponse
from app.services import audit_service as audit
from app.services import folio
from app.services import guest_profiles as profiles
from app.services import housekeeping_service as hk
from app.services import room_blocks as rb
from app.services.guest_display import booking_response
from app.services.pricing import if_leaving

router = APIRouter(tags=["admin-front-desk"])


class CheckInOptions(BaseModel):
    allow_not_ready: bool = False


class CheckOutOptions(BaseModel):
    allow_unpaid: bool = False


HK_LABEL = {"dirty": "dirty", "pickup": "waiting for a pickup clean"}


class FrontDeskToday(BaseModel):
    date: date
    arrivals: list[BookingResponse]      # due today (incl. those already checked in)
    departures: list[BookingResponse]    # due out today or overdue, plus those already gone today
    in_house: list[BookingResponse]      # checked in now
    not_arrived: list[BookingResponse]   # confirmed, arrival date passed, not checked in


def _rule(code: str, message: str):
    return errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, code, message)


async def _bookings(session: AsyncSession, *conds) -> list[BookingResponse]:
    rows = (await session.execute(
        select(Booking)
        .where(*conds)
        .options(selectinload(Booking.user), selectinload(Booking.guest))
        .order_by(Booking.room_id, Booking.id)
    )).scalars().all()
    return [booking_response(b) for b in rows]


@router.get("/front-desk/today", response_model=FrontDeskToday,
            dependencies=[Depends(require(Perm.BOOKINGS_VIEW))])
async def front_desk_today(session: AsyncSession = Depends(get_db)) -> FrontDeskToday:
    today = await local_today(session)
    return FrontDeskToday(
        date=today,
        arrivals=await _bookings(session, Booking.check_in == today,
                                 Booking.status.in_(("pending", "confirmed", "checked_in"))),
        departures=await _bookings(session, or_(
            and_(Booking.status == "checked_in", Booking.check_out <= today),
            and_(Booking.status == "checked_out", Booking.check_out == today),
        )),
        in_house=await _bookings(session, Booking.status == "checked_in"),
        not_arrived=await _bookings(session, Booking.status == "confirmed", Booking.check_in < today),
    )


async def _load(session: AsyncSession, booking_id: int) -> Booking:
    booking = await AdminRepository(session).get_booking_with_user(booking_id)
    if booking is None:
        raise errors.booking_not_found(booking_id)
    return booking


async def _finish(session, request, actor, booking_id, action, before) -> BookingResponse:
    repo = AdminRepository(session)
    await session.flush()
    after = await repo.get_booking_with_user(booking_id)
    audit.record(session, actor_id=actor.id, action=action, entity="booking", entity_id=booking_id,
                 before=before, after=audit.booking_snapshot(after), request=request)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    return booking_response(await repo.get_booking_with_user(booking_id))


@router.post("/bookings/{booking_id}/check-in", response_model=BookingResponse)
async def check_in(
    booking_id: int,
    request: Request,
    options: CheckInOptions | None = None,
    actor: User = Depends(require(Perm.BOOKINGS_STATUS)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    options = options or CheckInOptions()
    booking = await _load(session, booking_id)
    today = await local_today(session)
    if booking.status == "pending":
        raise _rule("NOT_CONFIRMED", "Confirm this booking before checking the guest in.")
    if booking.status != "confirmed":
        raise _rule("ILLEGAL_STATE_TRANSITION", f"A {booking.status} booking cannot be checked in.")
    if today < booking.check_in:
        raise _rule("TOO_EARLY", f"Check-in opens on the arrival date, {booking.check_in.isoformat()}.")
    if today >= booking.check_out:
        raise _rule("STAY_OVER", "This stay has already ended. Mark it as a no-show or edit the dates.")

    profiles.refuse_if_flagged(booking.guest)

    occupant = (await session.execute(
        select(Booking.id).where(
            Booking.room_id == booking.room_id, Booking.status == "checked_in", Booking.id != booking.id,
        ).limit(1)
    )).scalar_one_or_none()
    room = (await session.execute(select(Room).where(Room.id == booking.room_id))).scalar_one()
    if occupant is not None:
        raise errors.api_error(
            status.HTTP_409_CONFLICT, "ROOM_OCCUPIED",
            f"Room {room.room_number} still has a checked-in guest (booking #{occupant}). Check them out first.",
        )
    if room.availability != "in_service":
        raise errors.api_error(
            status.HTTP_409_CONFLICT, "ROOM_OUT_OF_ORDER",
            f"Room {room.room_number} is out of order ({room.availability_reason or 'no reason given'}). "
            "Move the booking to another room.",
        )
    block = await rb.block_on(session, room.id, today)
    if block is not None:
        raise errors.api_error(
            status.HTTP_409_CONFLICT, "ROOM_OUT_OF_ORDER",
            f"Room {room.room_number} is blocked until {block.end_date:%d %b} ({block.reason}). "
            "Move the booking to another room.",
        )
    if room.hk_status not in hk.READY_STATUSES and not options.allow_not_ready:
        raise errors.api_error(
            status.HTTP_409_CONFLICT, "ROOM_NOT_READY",
            f"Room {room.room_number} is {HK_LABEL.get(room.hk_status, room.hk_status)}. Check in anyway?",
        )

    before = audit.booking_snapshot(booking)
    booking.status = "checked_in"
    return await _finish(session, request, actor, booking_id, "booking.check_in", before)


@router.post("/bookings/{booking_id}/check-out", response_model=BookingResponse)
async def check_out(
    booking_id: int,
    request: Request,
    options: CheckOutOptions | None = None,
    actor: User = Depends(require(Perm.BOOKINGS_STATUS)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    booking = await _load(session, booking_id)
    if booking.status != "checked_in":
        raise _rule("NOT_CHECKED_IN", f"Only checked-in guests can be checked out (this booking is {booking.status}).")
    today = await local_today(session)
    # Early departure: the remaining nights go back on sale and aren't charged.
    leaving, price = if_leaving(booking, today)
    owed = await folio.balance(session, booking, room=price)
    if owed > 0 and not (options and options.allow_unpaid):
        nights = (leaving - booking.check_in).days
        stay = f"the {nights} night{'s' if nights != 1 else ''} stayed" if leaving < booking.check_out else "this stay"
        raise errors.api_error(
            status.HTTP_409_CONFLICT, "BALANCE_DUE",
            f"{booking_response(booking).guest_name} still owes {owed:,.2f} EGP for {stay}. Check out anyway?",
        )

    before = audit.booking_snapshot(booking)
    booking.total_price, booking.check_out = price, leaving
    booking.status = "checked_out"
    room = (await session.execute(select(Room).where(Room.id == booking.room_id))).scalar_one()
    await hk.on_check_out(session, room, booking.id, today, actor.id)
    return await _finish(session, request, actor, booking_id, "booking.check_out", before)


@router.post("/bookings/{booking_id}/no-show", response_model=BookingResponse)
async def no_show(
    booking_id: int,
    request: Request,
    actor: User = Depends(require(Perm.BOOKINGS_STATUS)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    booking = await _load(session, booking_id)
    if booking.status != "confirmed":
        raise _rule("ILLEGAL_STATE_TRANSITION", f"A {booking.status} booking cannot be marked as a no-show.")
    today = await local_today(session)
    if today < booking.check_in:
        raise _rule("TOO_EARLY", f"A guest can only be a no-show from the arrival date, {booking.check_in.isoformat()}.")
    before = audit.booking_snapshot(booking)
    booking.status = "no_show"
    return await _finish(session, request, actor, booking_id, "booking.no_show", before)
