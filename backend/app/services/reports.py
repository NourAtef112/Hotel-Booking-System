"""
reports.py — Period and daily reports, computed in SQL.

Occupancy, revenue, ADR and RevPAR are the ones in stats.py. On top of those:
  arrivals        stays whose check-in is in the period
  average stay    mean nights of those arrivals, whole stays
  lead time       mean days between making the booking and its check-in
  cancellations   cancelled ÷ (stays + cancelled + no-shows), by planned check-in;
  and no-shows    pending and rejected requests never became bookings, so they don't count
  source          website: booked by the guest; staff: entered in the dashboard
Periods are [start, end): the end day is not included.
"""

from __future__ import annotations

from datetime import date, timedelta

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.clock import LOCAL_TZ
from app.services import stats
from app.services.stats import _STAY, _STAYS, _money, _sql

DAILY_POINTS_UP_TO = 62  # days; longer periods are drawn month by month


def _month_shift(day: date, months: int) -> date:
    n = day.year * 12 + day.month - 1 + months
    return date(n // 12, n % 12 + 1, 1)


def previous_period(start: date, end: date) -> tuple[date, date]:
    """What to compare with: whole months → as many whole months before; else the same number of days before."""
    if start.day == 1 and end.day == 1:
        months = (end.year - start.year) * 12 + end.month - start.month
        return _month_shift(start, -months), start
    return start - (end - start), start


def _rate(part: int, whole: int) -> float:
    return round(100 * part / whole, 1) if whole else 0.0


async def _behaviour(session: AsyncSession, start: date, end: date) -> dict:
    row = (await session.execute(_sql(f"""
        SELECT COUNT(*) FILTER (WHERE status IN ({_STAY})) AS arrivals,
               AVG(check_out - check_in) FILTER (WHERE status IN ({_STAY})) AS stay,
               AVG(GREATEST(check_in - (created_at AT TIME ZONE '{LOCAL_TZ}')::date, 0))
                   FILTER (WHERE status IN ({_STAY})) AS lead,
               COUNT(*) FILTER (WHERE status = 'cancelled') AS cancelled,
               COUNT(*) FILTER (WHERE status = 'no_show') AS no_shows
        FROM bookings WHERE check_in >= :start AND check_in < :end
    """), {"start": start, "end": end})).one()
    decided = row.arrivals + row.cancelled + row.no_shows
    return {
        "arrivals": row.arrivals,
        "average_stay": round(float(row.stay or 0), 1),
        "lead_time": round(float(row.lead or 0), 1),
        "cancelled": row.cancelled, "cancellation_rate": _rate(row.cancelled, decided),
        "no_shows": row.no_shows, "no_show_rate": _rate(row.no_shows, decided),
    }


async def _figures(session: AsyncSession, start: date, end: date) -> dict:
    return {**await stats.performance(session, start, end), **await _behaviour(session, start, end)}


async def _by_type(session: AsyncSession, start: date, end: date) -> list[dict]:
    rows = (await session.execute(_sql(f"""
        WITH {_STAYS},
        sold AS (
            SELECT room_type, SUM(nights) AS nights, SUM(nights * nightly) AS revenue FROM stays GROUP BY room_type
        ),
        taken AS (
            SELECT s.room_type, COUNT(DISTINCT (s.room_id, s.first_night + n)) AS nights
            FROM stays s, generate_series(0, s.nights - 1) AS n WHERE s.is_active GROUP BY s.room_type
        ),
        open_rooms AS (SELECT room_type, COUNT(*) AS rooms FROM rooms WHERE is_active GROUP BY room_type)
        SELECT room_type, COALESCE(o.rooms, 0) AS rooms, COALESCE(t.nights, 0) AS occupied,
               COALESCE(s.nights, 0) AS sold, COALESCE(s.revenue, 0) AS revenue
        FROM open_rooms o FULL JOIN sold s USING (room_type) FULL JOIN taken t USING (room_type)
        ORDER BY room_type
    """), {"start": start, "end": end})).all()
    days = (end - start).days
    return [{
        "type": r.room_type, "rooms": r.rooms, "available_nights": r.rooms * days, "occupied_nights": r.occupied,
        "sold_nights": int(r.sold), "occupancy": _rate(r.occupied, r.rooms * days), "revenue": _money(r.revenue),
        "adr": _money(r.revenue / r.sold) if r.sold else 0.0,
        "revpar": _money(r.revenue / (r.rooms * days)) if r.rooms else 0.0,
    } for r in rows]


async def _by_source(session: AsyncSession, start: date, end: date) -> list[dict]:
    """Bookings made before created_by existed fall back to the account that owns them."""
    rows = {r.source: r for r in (await session.execute(_sql(f"""
        WITH {_STAYS}
        SELECT CASE WHEN u.role = 'guest' THEN 'website' ELSE 'staff' END AS source,
               COUNT(*) AS stays, SUM(s.nights) AS nights, SUM(s.nights * s.nightly) AS revenue
        FROM stays s JOIN users u ON u.id = s.booked_by GROUP BY 1
    """), {"start": start, "end": end})).all()}
    return [{
        "source": source, "stays": r.stays if r else 0, "nights": int(r.nights) if r else 0,
        "revenue": _money(r.revenue) if r else 0.0,
    } for source in ("website", "staff") for r in [rows.get(source)]]


async def _points(session: AsyncSession, start: date, end: date, rooms: int) -> tuple[str, list[dict]]:
    unit = "day" if (end - start).days <= DAILY_POINTS_UP_TO else "month"
    found = {r.period: r for r in (await session.execute(_sql(f"""
        WITH {_STAYS},
        nights AS (
            SELECT s.first_night + n AS night, s.room_id, s.is_active, s.nightly
            FROM stays s, generate_series(0, s.nights - 1) AS n
        )
        SELECT date_trunc('{unit}', night::timestamp)::date AS period,
               COUNT(DISTINCT (room_id, night)) FILTER (WHERE is_active) AS occupied, SUM(nightly) AS revenue
        FROM nights GROUP BY 1
    """), {"start": start, "end": end})).all()}
    points, day = [], start
    while day < end:
        until = min(day + timedelta(days=1) if unit == "day" else _month_shift(day, 1), end)
        row = found.get(day if unit == "day" else day.replace(day=1))
        points.append({
            "period": day,
            "occupancy": _rate(row.occupied if row else 0, rooms * (until - day).days),
            "revenue": _money(row.revenue) if row else 0.0,
        })
        day = until
    return unit, points


async def summary(session: AsyncSession, start: date, end: date) -> dict:
    before = previous_period(start, end)
    current = await _figures(session, start, end)
    granularity, points = await _points(session, start, end, current["rooms"])
    return {
        "current": current, "previous": await _figures(session, *before),
        "granularity": granularity, "points": points,
        "by_type": await _by_type(session, start, end), "by_source": await _by_source(session, start, end),
    }


async def out_of_order(session: AsyncSession, day: date, today: date) -> list[dict]:
    """Active rooms closed on `day`: by a dated block, or (today only) switched out right now."""
    rows = (await session.execute(text("""
        SELECT r.id AS room_id, r.room_number, k.kind::text AS kind, k.reason, k.end_date AS until
        FROM room_blocks k JOIN rooms r ON r.id = k.room_id
        WHERE r.is_active AND k.start_date <= :day AND k.end_date > :day
        UNION ALL
        SELECT r.id, r.room_number, r.availability::text, r.availability_reason, NULL
        FROM rooms r
        WHERE r.is_active AND r.availability <> 'in_service' AND :is_today
          AND NOT EXISTS (SELECT 1 FROM room_blocks k
                          WHERE k.room_id = r.id AND k.start_date <= :day AND k.end_date > :day)
        ORDER BY room_number
    """), {"day": day, "is_today": day == today})).mappings().all()
    return [dict(r) for r in rows]


async def day_activity(session: AsyncSession, day: date) -> dict:
    """Bookings made and cancelled on a Cairo calendar day, whatever dates they are for."""
    row = (await session.execute(text(f"""
        SELECT (SELECT COUNT(*) FROM bookings
                WHERE (created_at AT TIME ZONE '{LOCAL_TZ}')::date = :day) AS new_bookings,
               (SELECT COUNT(DISTINCT entity_id) FROM audit_log
                WHERE entity = 'booking' AND after->>'status' = 'cancelled'
                  AND (at AT TIME ZONE '{LOCAL_TZ}')::date = :day) AS cancellations
    """), {"day": day})).one()
    return {"new_bookings": row.new_bookings, "cancellations": row.cancellations}
