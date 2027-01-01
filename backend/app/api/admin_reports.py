"""
admin_reports.py — Management reports. Mounted under /api/admin.

  GET /reports/summary   a period next to the one before it, by room type and by source
  GET /reports/daily     one day: rooms, money, arrivals, departures, no-shows

Definitions are in app/services/reports.py and stats.py. Needs reports.view.
"""

from __future__ import annotations

from datetime import date, timedelta

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.admin_stats import _period
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, Room
from app.repositories.guest_repo import COUNTED_STATUSES
from app.schemas.admin import BookingResponse
from app.services import reports, stats
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-reports"], dependencies=[Depends(require(Perm.REPORTS_VIEW))])

YEARS = range(2000, 2101)  # keeps date arithmetic clear of the calendar's ends


class Performance(BaseModel):
    date_from: date
    date_to: date
    rooms: int
    available_nights: int
    occupied_nights: int
    sold_nights: int
    occupancy: float  # percent
    revenue: float
    adr: float
    revpar: float


class PeriodFigures(Performance):
    arrivals: int
    average_stay: float       # nights
    lead_time: float          # days
    cancelled: int
    cancellation_rate: float  # percent
    no_shows: int
    no_show_rate: float       # percent


class ReportPoint(BaseModel):
    period: date
    occupancy: float
    revenue: float


class TypeRow(BaseModel):
    type: str
    rooms: int
    available_nights: int
    occupied_nights: int
    sold_nights: int
    occupancy: float
    revenue: float
    adr: float
    revpar: float


class SourceRow(BaseModel):
    source: str  # website | staff
    stays: int
    nights: int
    revenue: float


class SummaryReport(BaseModel):
    today: date
    current: PeriodFigures
    previous: PeriodFigures
    granularity: str  # day | month
    points: list[ReportPoint]
    by_type: list[TypeRow]
    by_source: list[SourceRow]


class ReportBooking(BookingResponse):
    room_number: str


class ClosedRoom(BaseModel):
    room_id: int
    room_number: str
    kind: str
    reason: str | None
    until: date | None


class DailyReport(BaseModel):
    date: date
    today: date
    night: Performance
    month_to_date: Performance
    vacant_rooms: int           # active, not taken and not out of order
    out_of_order: list[ClosedRoom]
    arrivals: list[ReportBooking]
    departures: list[ReportBooking]
    staying: list[ReportBooking]  # in the room that night, arrivals included
    no_shows: list[ReportBooking]
    new_bookings: int
    cancellations: int


def _check_year(*days: date | None) -> None:
    if any(d is not None and d.year not in YEARS for d in days):
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE_RANGE",
                               f"Choose a date between {YEARS[0]} and {YEARS[-1]}.")


async def _bookings(session: AsyncSession, *conds) -> list[ReportBooking]:
    rows = (await session.execute(
        select(Booking, Room.room_number).join(Room, Room.id == Booking.room_id).where(*conds)
        .options(selectinload(Booking.user), selectinload(Booking.guest))
        .order_by(Room.room_number, Booking.id)
    )).all()
    return [ReportBooking(**booking_response(b).model_dump(), room_number=number) for b, number in rows]


@router.get("/reports/summary", response_model=SummaryReport)
async def summary_report(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None, description="Day after the last day counted"),
    session: AsyncSession = Depends(get_db),
):
    _check_year(date_from, date_to)
    start, end = await _period(session, date_from, date_to)
    return {"today": await local_today(session), **await reports.summary(session, start, end)}


@router.get("/reports/daily", response_model=DailyReport)
async def daily_report(
    day: date | None = Query(default=None, alias="date", description="Defaults to today (Cairo)"),
    session: AsyncSession = Depends(get_db),
):
    _check_year(day)
    today = await local_today(session)
    day = day or today
    after = day + timedelta(days=1)
    stay = Booking.status.in_(COUNTED_STATUSES)
    staying = await _bookings(session, stay, Booking.check_in <= day, Booking.check_out > day)
    closed = await reports.out_of_order(session, day, today)
    active = set((await session.execute(select(Room.id).where(Room.is_active.is_(True)))).scalars())
    return {
        "date": day, "today": today,
        "night": await stats.performance(session, day, after),
        "month_to_date": await stats.performance(session, day.replace(day=1), after),
        "vacant_rooms": len(active - {b.room_id for b in staying} - {c["room_id"] for c in closed}),
        "out_of_order": closed,
        "arrivals": await _bookings(session, stay, Booking.check_in == day),
        "departures": await _bookings(session, stay, Booking.check_out == day),
        "staying": staying,
        "no_shows": await _bookings(session, Booking.status == "no_show", Booking.check_in == day),
        **await reports.day_activity(session, day),
    }
