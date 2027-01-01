"""
night_audit.py — Check a day, then close it and keep its figures.

Before a day can be closed, nothing may be left hanging from it:
  not_arrived   confirmed, should have arrived by that day (check in, no-show, or change the dates)
  unanswered    requests for that day or earlier that nobody confirmed or declined
  not_left      still checked in, should have left by that day
Guests who left that day owing money are shown, but don't stop it: the desk
already agreed to that at check-out.

Closing keeps a copy of the figures, so a later change to a booking doesn't
change what was reported for that night. It doesn't lock anything.
"""

from __future__ import annotations

from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.clock import LOCAL_TZ
from app.models.models import Booking, NightAudit
from app.repositories.guest_repo import COUNTED_STATUSES
from app.services import folio, reports, stats

BLOCKING = ("not_arrived", "unanswered", "not_left")


async def _bookings(session: AsyncSession, *conds) -> list[Booking]:
    return list((await session.execute(
        select(Booking).where(*conds)
        .options(selectinload(Booking.user), selectinload(Booking.guest), selectinload(Booking.room))
        .order_by(Booking.check_in, Booking.id)
    )).scalars())


async def checks(session: AsyncSession, day: date) -> dict[str, list[Booking]]:
    return {
        "not_arrived": await _bookings(session, Booking.status == "confirmed", Booking.check_in <= day),
        "unanswered": await _bookings(session, Booking.status == "pending", Booking.check_in <= day),
        "not_left": await _bookings(session, Booking.status == "checked_in", Booking.check_out <= day),
    }


async def left_owing(session: AsyncSession, day: date) -> list[tuple[Booking, Decimal]]:
    left = await _bookings(session, Booking.status.in_(("checked_out", "completed")), Booking.check_out == day)
    owed = [(b, await folio.balance(session, b)) for b in left]
    return [(b, amount) for b, amount in owed if amount > 0]


async def figures(session: AsyncSession, day: date, today: date) -> dict:
    """Plain numbers only (no names): this is what a closed day keeps."""
    night = await stats.performance(session, day, day + timedelta(days=1))
    marks = ", ".join(f"'{s}'" for s in COUNTED_STATUSES)  # constants, not input
    counts = (await session.execute(text(f"""
        SELECT COUNT(*) FILTER (WHERE status IN ({marks}) AND check_in = :day) AS arrivals,
               COUNT(*) FILTER (WHERE status IN ({marks}) AND check_out = :day) AS departures,
               COUNT(*) FILTER (WHERE status = 'no_show' AND check_in = :day) AS no_shows
        FROM bookings
    """), {"day": day})).mappings().one()
    money = (await session.execute(text(f"""
        SELECT method::text AS method, COUNT(*) FILTER (WHERE kind = 'payment') AS payments,
               COALESCE(SUM(amount) FILTER (WHERE kind = 'payment'), 0) AS taken,
               COALESCE(SUM(amount) FILTER (WHERE kind = 'refund'), 0) AS refunded
        FROM payments WHERE (created_at AT TIME ZONE '{LOCAL_TZ}')::date = :day
        GROUP BY payments.method ORDER BY payments.method
    """), {"day": day})).mappings().all()
    owing = await left_owing(session, day)
    return {
        "rooms": night["rooms"], "occupied": night["occupied_nights"], "occupancy": night["occupancy"],
        "revenue": night["revenue"], "adr": night["adr"], "revpar": night["revpar"], **counts,
        "out_of_order": len(await reports.out_of_order(session, day, today)),
        **await reports.day_activity(session, day),
        "money": [{"method": m["method"], "payments": m["payments"], "taken": float(m["taken"]),
                   "refunded": float(m["refunded"])} for m in money],
        "left_owing": len(owing), "left_owing_amount": float(sum((a for _, a in owing), Decimal(0))),
    }


async def last_closed(session: AsyncSession) -> date | None:
    return (await session.execute(select(NightAudit.day).order_by(NightAudit.day.desc()).limit(1))).scalar_one_or_none()
