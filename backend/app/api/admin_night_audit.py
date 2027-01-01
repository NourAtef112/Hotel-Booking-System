"""
admin_night_audit.py — Close the day. Mounted under /api/admin.

  GET    /night-audit?date    night_audit.view     what is left to do for a day, and its figures
  GET    /night-audit/days    night_audit.view     closed days, newest first
  POST   /night-audit/close   night_audit.run
  DELETE /night-audit/{date}  night_audit.reopen   the last closed day only (managers)

Days are closed one after the other; the first one may be any day. Rules are in
app/services/night_audit.py. Closing and reopening are audited.
"""

from __future__ import annotations

from datetime import date, datetime, timedelta

from fastapi import APIRouter, Depends, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import Booking, NightAudit, User
from app.services import audit_service as audit
from app.services import night_audit as na
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-night-audit"])


class AuditBooking(BaseModel):
    id: int
    guest_name: str
    room_number: str
    check_in: date
    check_out: date
    owes: float | None = None


class Taken(BaseModel):
    method: str
    payments: int
    taken: float
    refunded: float


class Figures(BaseModel):
    rooms: int
    occupied: int
    occupancy: float  # percent
    revenue: float
    adr: float
    revpar: float
    arrivals: int
    departures: int
    no_shows: int
    out_of_order: int
    new_bookings: int
    cancellations: int
    money: list[Taken]
    left_owing: int
    left_owing_amount: float


class ClosedDay(BaseModel):
    day: date
    figures: Figures
    note: str | None
    closed_by_name: str | None
    closed_at: datetime


class DayCheck(BaseModel):
    day: date
    today: date
    last_closed: date | None
    closed: bool
    not_arrived: list[AuditBooking]
    unanswered: list[AuditBooking]
    not_left: list[AuditBooking]
    left_owing: list[AuditBooking]
    figures: Figures


class ClosedDays(BaseModel):
    items: list[ClosedDay]
    total: int


class CloseDay(BaseModel):
    day: date
    note: str | None = Field(default=None, max_length=1000)


def _rule(code: str, message: str):
    return errors.api_error(status.HTTP_409_CONFLICT, code, message)


def _row(b: Booking, owes=None) -> AuditBooking:
    return AuditBooking(id=b.id, guest_name=booking_response(b).guest_name, room_number=b.room.room_number,
                        check_in=b.check_in, check_out=b.check_out, owes=owes)


@router.get("/night-audit", response_model=DayCheck, dependencies=[Depends(require(Perm.NIGHT_AUDIT_VIEW))])
async def check_day(
    day: date | None = Query(default=None, alias="date", description="Defaults to the next day to close"),
    session: AsyncSession = Depends(get_db),
) -> DayCheck:
    today = await local_today(session)
    last = await na.last_closed(session)
    if day is None:
        day = min(last + timedelta(days=1), today) if last else today
    if day > today:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE", "This day has not come yet.")
    closed = (await session.execute(select(NightAudit.id).where(NightAudit.day == day))).scalar_one_or_none()
    return DayCheck(
        day=day, today=today, last_closed=last, closed=closed is not None,
        **{k: [_row(b) for b in rows] for k, rows in (await na.checks(session, day)).items()},
        left_owing=[_row(b, float(owes)) for b, owes in await na.left_owing(session, day)],
        figures=await na.figures(session, day, today),
    )


@router.get("/night-audit/days", response_model=ClosedDays, dependencies=[Depends(require(Perm.NIGHT_AUDIT_VIEW))])
async def closed_days(
    limit: int = Query(default=30, ge=1, le=366),
    session: AsyncSession = Depends(get_db),
) -> ClosedDays:
    rows = (await session.execute(
        select(NightAudit, User.full_name).outerjoin(User, User.id == NightAudit.closed_by)
        .order_by(NightAudit.day.desc()).limit(limit)
    )).tuples().all()
    return ClosedDays(
        items=[ClosedDay(day=a.day, figures=a.figures, note=a.note, closed_by_name=name, closed_at=a.closed_at)
               for a, name in rows],
        total=(await session.execute(select(func.count(NightAudit.id)))).scalar_one(),
    )


@router.post("/night-audit/close", response_model=ClosedDay, status_code=status.HTTP_201_CREATED)
async def close_day(
    payload: CloseDay,
    request: Request,
    actor: User = Depends(require(Perm.NIGHT_AUDIT_RUN)),
    session: AsyncSession = Depends(get_db),
) -> ClosedDay:
    day, today, last = payload.day, await local_today(session), await na.last_closed(session)
    if day > today:
        raise _rule("INVALID_DATE", "This day has not come yet.")
    if last is not None and day <= last:
        raise _rule("ALREADY_CLOSED", "This day is already closed.")
    if last is not None and day != last + timedelta(days=1):
        raise _rule("DAY_SKIPPED", f"Close {last + timedelta(days=1):%d %b %Y} first.")
    left = sum(len(rows) for rows in (await na.checks(session, day)).values())
    if left:
        raise _rule("DAY_NOT_READY", f"{left} booking{'s' if left > 1 else ''} still need an answer before this day can be closed.")

    closing = NightAudit(day=day, figures=await na.figures(session, day, today),
                         note=(payload.note or "").strip() or None, closed_by=actor.id)
    name = actor.full_name
    session.add(closing)
    try:
        await session.flush()
        audit.record(session, actor_id=actor.id, action="night_audit.close", entity="night_audit", entity_id=closing.id,
                     after={"date": day, "notes": closing.note}, request=request)
        await session.commit()
    except IntegrityError:  # someone else closed it a moment ago
        await session.rollback()
        raise _rule("ALREADY_CLOSED", "This day is already closed.")
    await session.refresh(closing)
    return ClosedDay(day=closing.day, figures=closing.figures, note=closing.note, closed_by_name=name,
                     closed_at=closing.closed_at)


@router.delete("/night-audit/{day}", status_code=status.HTTP_204_NO_CONTENT)
async def reopen_day(
    day: date,
    request: Request,
    actor: User = Depends(require(Perm.NIGHT_AUDIT_REOPEN)),
    session: AsyncSession = Depends(get_db),
) -> Response:
    closing = (await session.execute(select(NightAudit).where(NightAudit.day == day))).scalar_one_or_none()
    if closing is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "DAY_NOT_CLOSED", "This day is not closed.")
    if day != await na.last_closed(session):
        raise _rule("NOT_THE_LAST_DAY", "Only the last closed day can be opened again.")
    audit.record(session, actor_id=actor.id, action="night_audit.reopen", entity="night_audit", entity_id=closing.id,
                 before={"date": day, "notes": closing.note, "revenue": closing.figures.get("revenue")}, request=request)
    await session.delete(closing)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)
