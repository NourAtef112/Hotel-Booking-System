"""
admin_stats.py — Dashboard figures. Mounted under /api/admin.

  GET /stats/overview            occupancy, revenue, ADR, RevPAR for a period; counts by status
  GET /stats/revenue             revenue and arrivals per month or day, and per room type
  GET /rooms/{id}/activity       one room's totals, upcoming and recent bookings
  GET /rooms/unavailable         ids of rooms that can't be sold for a stay

Definitions are in app/services/stats.py. Periods default to the current month
(Cairo) and exclude their last day.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Literal

from fastapi import APIRouter, Depends, Query, status
from pydantic import BaseModel
from sqlalchemy import and_, func, not_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, Room
from app.repositories.guest_repo import COUNTED_STATUSES
from app.schemas.admin import BookingResponse
from app.services import stats
from app.services.booking_service import ACTIVE_STATUSES
from app.services.guest_display import booking_response
from app.services.room_blocks import unavailable_room_ids

router = APIRouter(tags=["admin-stats"], dependencies=[Depends(require(Perm.BOOKINGS_VIEW, Perm.ROOMS_VIEW))])

MAX_DAYS = 1100  # three years
RECENT = 5


class OverviewStats(BaseModel):
    date_from: date
    date_to: date
    rooms: int
    available_nights: int
    occupied_nights: int
    sold_nights: int
    occupancy: float          # percent
    revenue: float
    adr: float
    revpar: float
    counts: dict[str, int]    # every booking ever, by status
    confirmed_revenue: float  # every stay ever
    pending_revenue: float


class RevenuePoint(BaseModel):
    period: date
    arrivals: int
    revenue: float


class TypeRevenue(BaseModel):
    type: str
    revenue: float


class RevenueSeries(BaseModel):
    date_from: date
    date_to: date
    granularity: str
    points: list[RevenuePoint]
    by_type: list[TypeRevenue]


class RoomActivity(BaseModel):
    total: int
    revenue: float
    occupied_today: bool
    upcoming: list[BookingResponse]
    recent: list[BookingResponse]


async def _period(session: AsyncSession, start: date | None, end: date | None) -> tuple[date, date]:
    if start is None and end is None:
        start = (await local_today(session)).replace(day=1)
        end = (start + timedelta(days=32)).replace(day=1)
    if start is None or end is None:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE_RANGE",
                               "Give both date_from and date_to, or neither.")
    if end <= start:
        raise errors.invalid_date_range()
    if (end - start).days > MAX_DAYS:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "RANGE_TOO_LONG",
                               f"Ask for at most {MAX_DAYS} days at a time.")
    return start, end


@router.get("/stats/overview", response_model=OverviewStats)
async def overview_stats(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None, description="Day after the last day counted"),
    session: AsyncSession = Depends(get_db),
):
    return await stats.overview(session, *await _period(session, date_from, date_to))


@router.get("/stats/revenue", response_model=RevenueSeries)
async def revenue_stats(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None, description="Day after the last day counted"),
    granularity: Literal["month", "day"] = "month",
    session: AsyncSession = Depends(get_db),
):
    return await stats.revenue_series(session, *await _period(session, date_from, date_to), granularity)


@router.get("/rooms/unavailable", response_model=list[int])
async def unavailable_rooms(
    date_from: date = Query(description="Arrival"),
    date_to: date = Query(description="Departure"),
    session: AsyncSession = Depends(get_db),
) -> list[int]:
    if date_to <= date_from:
        raise errors.invalid_date_range()
    return sorted(await unavailable_room_ids(session, date_from, date_to))


@router.get("/rooms/{room_id}/activity", response_model=RoomActivity)
async def room_activity(room_id: int, session: AsyncSession = Depends(get_db)) -> RoomActivity:
    if await session.get(Room, room_id) is None:
        raise errors.room_not_found(room_id)
    today = await local_today(session)
    in_room = Booking.room_id == room_id
    ahead = and_(Booking.status.in_(ACTIVE_STATUSES), Booking.check_out > today)
    total, revenue, now = (await session.execute(select(
        func.count(Booking.id),
        func.coalesce(func.sum(Booking.total_price).filter(Booking.status.in_(COUNTED_STATUSES)), 0),
        func.count(Booking.id).filter(ahead, Booking.check_in <= today),
    ).where(in_room))).one()
    rows = select(Booking).where(in_room).options(selectinload(Booking.user), selectinload(Booking.guest))
    upcoming = (await session.execute(rows.where(ahead).order_by(Booking.check_in, Booking.id))).scalars().all()
    recent = (await session.execute(
        rows.where(not_(ahead)).order_by(Booking.check_in.desc(), Booking.id.desc()).limit(RECENT)
    )).scalars().all()
    return RoomActivity(total=total, revenue=float(revenue), occupied_today=now > 0,
                        upcoming=[booking_response(b) for b in upcoming], recent=[booking_response(b) for b in recent])
