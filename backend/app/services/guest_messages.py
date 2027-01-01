"""
guest_messages.py — Messages to guests about their booking, in English or Arabic.

Staff pick a ready text, may change it, and send it by e-mail or open it in
WhatsApp. WhatsApp needs no account with Meta: we only build a wa.me link, so
its status is "opened"; nobody can tell us whether it was really sent.

With GUEST_EMAILS_AUTO on, a confirmed, rejected or cancelled booking e-mails
its guest by itself. The row is saved with the change and sent afterwards, so a
slow mail server never holds up the desk.
"""

from __future__ import annotations

import logging
import re
from datetime import date
from urllib.parse import quote

from fastapi import BackgroundTasks
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core import database
from app.core.config import settings
from app.models.models import Booking, GuestMessage
from app.services import mailer
from app.services.guest_display import booking_response

log = logging.getLogger(__name__)

HOUSE = {"en": "E-JUST Guest House", "ar": "دار ضيافة الجامعة المصرية اليابانية"}
PLACE = {"en": "New Borg El Arab City, Alexandria", "ar": "مدينة برج العرب الجديدة، الإسكندرية"}
AR_MONTHS = ("يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر")

# booking status -> the texts offered, the likeliest first
OFFERED: dict[str, tuple[str, ...]] = {
    "pending": ("received",),
    "confirmed": ("confirmed", "reminder"),
    "checked_in": (),
    "checked_out": ("thanks",),
    "completed": ("thanks",),
    "rejected": ("rejected",),
    "cancelled": ("cancelled",),
    "no_show": (),
}
AUTOMATIC = frozenset({"confirmed", "rejected", "cancelled"})

STAY = {
    "en": "Booking: #{id}\nRoom: {room}\nArrival: {check_in}\nDeparture: {check_out}\nNights: {nights}\nPrice: {price} EGP",
    "ar": "رقم الحجز: {id}\nالغرفة: {room}\nالوصول: {check_in}\nالمغادرة: {check_out}\nعدد الليالي: {nights}\nالسعر: {price} جنيه",
}
# kind -> language -> (subject, body); {stay} is the block above
TEXTS: dict[str, dict[str, tuple[str, str]]] = {
    "received": {
        "en": ("We received your booking request #{id}",
               "We received your booking request. We will write to you when it is confirmed.\n\n{stay}"),
        "ar": ("استلمنا طلب الحجز رقم {id}", "استلمنا طلب الحجز الخاص بك، وسنراسلك عند تأكيده.\n\n{stay}"),
    },
    "confirmed": {
        "en": ("Your booking #{id} is confirmed",
               "Your booking is confirmed.\n\n{stay}\n\nPlease bring your ID or passport for check-in.\nAddress: {place}"),
        "ar": ("تم تأكيد حجزك رقم {id}",
               "تم تأكيد حجزك.\n\n{stay}\n\nبرجاء إحضار بطاقة الهوية أو جواز السفر عند تسجيل الوصول.\nالعنوان: {place}"),
    },
    "reminder": {
        "en": ("Your stay begins on {check_in}",
               "We are looking forward to your arrival on {check_in}.\n\n{stay}\n\n"
               "Please bring your ID or passport for check-in. If your plans have changed, please tell us.\nAddress: {place}"),
        "ar": ("إقامتك تبدأ يوم {check_in}",
               "نتطلع إلى استقبالك يوم {check_in}.\n\n{stay}\n\n"
               "برجاء إحضار بطاقة الهوية أو جواز السفر عند تسجيل الوصول. إذا تغيرت خططك فبرجاء إبلاغنا.\nالعنوان: {place}"),
    },
    "thanks": {
        "en": ("Thank you for staying with us", "Thank you for staying with us. We hope to see you again."),
        "ar": ("شكرًا لإقامتك معنا", "شكرًا لإقامتك معنا، ونتمنى أن نراك مرة أخرى."),
    },
    "rejected": {
        "en": ("Your booking request #{id}", "We are sorry, we cannot confirm this booking request.\n\n{stay}"),
        "ar": ("طلب الحجز رقم {id}", "نأسف، لا يمكننا تأكيد طلب الحجز هذا.\n\n{stay}"),
    },
    "cancelled": {
        "en": ("Your booking #{id} is cancelled",
               "Your booking is cancelled.\n\n{stay}\n\nIf you did not expect this, please contact us."),
        "ar": ("تم إلغاء حجزك رقم {id}", "تم إلغاء حجزك.\n\n{stay}\n\nإذا لم تكن تتوقع ذلك فبرجاء التواصل معنا."),
    },
}
HELLO = {"en": "Dear {name},", "ar": "السيد/ة {name}،"}
BYE = {"en": "Kind regards,", "ar": "مع أطيب التحيات،"}


def _day(d: date, language: str) -> str:
    return f"{d.day} {AR_MONTHS[d.month - 1]} {d.year}" if language == "ar" else f"{d.day} {d:%B %Y}"


def compose(booking: Booking, kind: str, language: str) -> tuple[str, str]:
    """(subject, body). The booking needs its room, guest and user loaded."""
    facts = {
        "id": booking.id, "room": booking.room.room_number, "nights": (booking.check_out - booking.check_in).days,
        "check_in": _day(booking.check_in, language), "check_out": _day(booking.check_out, language),
        "price": f"{booking.total_price:,.2f}", "place": PLACE[language],
    }
    subject, body = TEXTS[kind][language]
    text = body.format(**facts, stay=STAY[language].format(**facts))
    hello = HELLO[language].format(name=booking_response(booking).guest_name)
    return subject.format(**facts), f"{hello}\n\n{text}\n\n{BYE[language]}\n{HOUSE[language]}"


def whatsapp_number(phone: str | None) -> str | None:
    """Digits with the country code, as wa.me wants. A number like 010… is Egyptian."""
    raw = (phone or "").strip()
    digits = re.sub(r"[^0-9]", "", raw)
    if digits.startswith("00"):
        digits = digits[2:]
    elif not raw.startswith("+") and re.fullmatch(r"01[0-9]{9}", digits):
        digits = "2" + digits
    elif digits.startswith("2001"):  # +20 010…: the 0 belongs to local calls only
        digits = "20" + digits[3:]
    return digits if 10 <= len(digits) <= 15 and not digits.startswith("0") else None


def whatsapp_link(number: str, body: str) -> str:
    return f"https://wa.me/{number}?text={quote(body, safe='')}"


async def load(session: AsyncSession, booking_id: int) -> Booking | None:
    return (await session.execute(
        select(Booking).where(Booking.id == booking_id)
        .options(selectinload(Booking.user), selectinload(Booking.guest), selectinload(Booking.room))
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()


async def deliver(session: AsyncSession, message: GuestMessage) -> None:
    """Send a queued e-mail and note how it went."""
    try:
        await mailer.send(message.recipient, message.subject or "", message.body)
        message.status, message.error = "sent", None
    except mailer.MailError as exc:
        message.status, message.error = "failed", str(exc)
    await session.commit()


async def _deliver_later(message_id: int) -> None:
    async with database.AsyncSessionLocal() as session:
        message = await session.get(GuestMessage, message_id)
        if message is not None and message.status == "queued":
            await deliver(session, message)


async def booking_changed(session: AsyncSession, booking_id: int, tasks: BackgroundTasks) -> None:
    """Called after the change is saved. Writing to the guest must never undo or fail it."""
    if not (settings.GUEST_EMAILS_AUTO and mailer.ready()):
        return
    try:
        booking = await load(session, booking_id)
        to = booking_response(booking).guest_email if booking else None
        if booking is None or booking.status not in AUTOMATIC or not to:
            return
        subject, body = compose(booking, booking.status, "en")
        _, arabic = compose(booking, booking.status, "ar")
        message = GuestMessage(booking_id=booking_id, channel="email", kind=booking.status, recipient=to,
                               subject=subject, body=f"{body}\n\n――――――\n\n{arabic}", status="queued")
        session.add(message)
        await session.commit()
        tasks.add_task(_deliver_later, message.id)
    except Exception:
        await session.rollback()
        log.exception("Could not write the automatic e-mail for booking %s", booking_id)
