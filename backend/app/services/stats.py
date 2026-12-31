"""
stats.py — Figures for the dashboard, computed in SQL over every booking.

Definitions
  stay            confirmed, checked in, checked out or completed
  revenue         a stay's total_price spread evenly over its nights; a period
                  gets only the nights that fall inside it
  occupancy       room-nights taken by stays ÷ (active rooms × nights)
  ADR             revenue ÷ nights sold
  RevPAR          revenue ÷ (active rooms × nights)
Periods are [start, end): the end day is not included.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import Date, bindparam, func, select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Booking, Room
from app.repositories.guest_repo import COUNTED_STATUSES

_STAY = ", ".join(f"'{s}'" for s in COUNTED_STATUSES)  # constants, not input

# Every stay touching [:start, :end), cut to that window.
_STAYS = f"""
    stays AS (
        SELECT b.room_id, r.room_type, r.is_active, COALESCE(b.created_by, b.user_id) AS booked_by,
               GREATEST(b.check_in, :start) AS first_night,
               LEAST(b.check_out, :end) - GREATEST(b.check_in, :start) AS nights,
               b.total_price / (b.check_out - b.check_in) AS nightly
        FROM bookings b JOIN rooms r ON r.id = b.room_id
        WHERE b.status IN ({_STAY}) AND b.check_in < :end AND b.check_out > :start
    )
"""


def _sql(query: str):
    return text(query).bindparams(bindparam("start", type_=Date), bindparam("end", type_=Date))


def _money(value) -> float:
    return round(float(value or 0), 2)


async def booking_counts(session: AsyncSession) -> dict[str, int]:
    """How many bookings are in each status (statuses with none are left out)."""
    rows = await session.execute(select(Booking.status, func.count()).group_by(Booking.status))
    return {status: n for status, n in rows}


async def performance(session: AsyncSession, start: date, end: date) -> dict:
    """Occupancy, revenue, ADR and RevPAR of one period."""
    nights = (end - start).days
    rooms = (await session.execute(select(func.count(Room.id)).where(Room.is_active.is_(True)))).scalar_one()
    row = (await session.execute(_sql(f"""
        WITH {_STAYS}
        SELECT COALESCE(SUM(nights), 0) AS sold,
               COALESCE(SUM(nights * nightly), 0) AS revenue,
               -- Distinct, because a room can be sold again after a stay is closed early.
               (SELECT COUNT(DISTINCT (s.room_id, s.first_night + n))
                FROM stays s, generate_series(0, s.nights - 1) AS n WHERE s.is_active) AS occupied
        FROM stays
    """), {"start": start, "end": end})).one()
    available = rooms * nights
    return {
        "date_from": start, "date_to": end,
        "rooms": rooms, "available_nights": available,
        "occupied_nights": row.occupied, "sold_nights": int(row.sold),
        "occupancy": round(100 * row.occupied / available, 1) if available else 0.0,
        "revenue": _money(row.revenue),
        "adr": _money(row.revenue / row.sold) if row.sold else 0.0,
        "revpar": _money(row.revenue / available) if available else 0.0,
    }


async def overview(session: AsyncSession, start: date, end: date) -> dict:
    total = Booking.total_price
    lifetime = (await session.execute(select(
        func.sum(total).filter(Booking.status.in_(COUNTED_STATUSES)).label("confirmed"),
        func.sum(total).filter(Booking.status == "pending").label("pending"),
    ))).one()
    return {
        **await performance(session, start, end),
        "counts": await booking_counts(session),
        "confirmed_revenue": _money(lifetime.confirmed),
        "pending_revenue": _money(lifetime.pending),
    }


async def revenue_series(session: AsyncSession, start: date, end: date, granularity: str) -> dict:
    """Revenue and arrivals per month or day (empty periods included), and revenue per room type."""
    unit = {"month": "month", "day": "day"}[granularity]
    params = {"start": start, "end": end}
    points = (await session.execute(_sql(f"""
        WITH periods AS (
            SELECT GREATEST(g::date, :start) AS p_from, LEAST((g + interval '1 {unit}')::date, :end) AS p_to
            FROM generate_series(date_trunc('{unit}', :start ::timestamp), :end ::timestamp - interval '1 day',
                                 interval '1 {unit}') AS g
        )
        SELECT p.p_from AS period,
               COUNT(b.id) FILTER (WHERE b.check_in >= p.p_from) AS arrivals,
               COALESCE(SUM((LEAST(b.check_out, p.p_to) - GREATEST(b.check_in, p.p_from))
                            * b.total_price / (b.check_out - b.check_in)), 0) AS revenue
        FROM periods p
        LEFT JOIN bookings b ON b.status IN ({_STAY}) AND b.check_in < p.p_to AND b.check_out > p.p_from
        GROUP BY p.p_from ORDER BY p.p_from
    """), params)).all()
    types = (await session.execute(_sql(f"""
        WITH {_STAYS}
        SELECT room_type, SUM(nights * nightly) AS revenue FROM stays GROUP BY room_type ORDER BY 2 DESC, 1
    """), params)).all()
    return {
        "date_from": start, "date_to": end, "granularity": granularity,
        "points": [{"period": p.period, "arrivals": p.arrivals, "revenue": _money(p.revenue)} for p in points],
        "by_type": [{"type": t.room_type, "revenue": _money(t.revenue)} for t in types],
    }
