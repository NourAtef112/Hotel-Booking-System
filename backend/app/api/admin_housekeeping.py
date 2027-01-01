"""
admin_housekeeping.py — Shared housekeeping board, room cleaning status,
room availability and housekeeping tasks. Mounted under /api/admin.

  GET   /housekeeping/board               rooms.view           (also runs the daily stay-over step)
  POST  /housekeeping/daily-run           housekeeping.update  (for a scheduler; the board does it too)
  PATCH /rooms/{id}/housekeeping          housekeeping.update
  PATCH /rooms/{id}/availability          rooms.availability
  POST  /housekeeping/tasks               housekeeping.update
  PATCH /housekeeping/tasks/{id}          housekeeping.update

Rules live in app/services/housekeeping_service.py. Every change is audited.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, Request, status
from pydantic import BaseModel
from sqlalchemy import or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import ROLE_PERMISSIONS, Perm
from app.models.models import Booking, HousekeepingTask, Room, RoomBlock, User
from app.schemas.housekeeping import (
    BlockToday, BoardRoom, HousekeepingBoard, RoomAvailabilityUpdate, RoomHKUpdate, StaffRef, TaskCreate, TaskOut, TaskUpdate,
)
from app.services import audit_service as audit
from app.services import saved_forms
from app.services import housekeeping_service as hk
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-housekeeping"])

HK_ROLES = tuple(r for r, perms in ROLE_PERMISSIONS.items() if Perm.HOUSEKEEPING_UPDATE in perms)


def _rule(code: str, message: str, http_status: int = status.HTTP_422_UNPROCESSABLE_ENTITY):
    return errors.api_error(http_status, code, message)


def _task_out(t: HousekeepingTask) -> TaskOut:
    return TaskOut(
        id=t.id, room_id=t.room_id, booking_id=t.booking_id, kind=t.kind, status=t.status, due_date=t.due_date,
        assigned_to=t.assigned_to, assigned_to_name=t.assignee.full_name if t.assignee else None,
        notes=t.notes, created_at=t.created_at, started_at=t.started_at, completed_at=t.completed_at,
        completed_by_name=t.completer.full_name if t.completer else None,
    )


def _task_snapshot(t: HousekeepingTask) -> dict:
    return {"room_id": t.room_id, "kind": t.kind, "status": t.status, "due_date": t.due_date,
            "assigned_to": t.assigned_to, "notes": t.notes}


async def _board_rooms(session: AsyncSession, today, room_id: int | None = None) -> list[BoardRoom]:
    room_q = (select(Room).where(Room.is_active.is_(True)).options(selectinload(Room.hk_updater))
              .order_by(Room.room_number))
    if room_id is not None:
        room_q = room_q.where(Room.id == room_id)
    rooms = (await session.execute(room_q)).scalars().all()
    ids = [r.id for r in rooms]
    if not ids:
        return []

    bookings = (await session.execute(
        select(Booking)
        .where(Booking.room_id.in_(ids), or_(
            Booking.status == "checked_in",
            (Booking.check_in == today) & Booking.status.in_(("pending", "confirmed")),
        ))
        .options(selectinload(Booking.user), selectinload(Booking.guest))
    )).scalars().all()
    in_house = {b.room_id: b for b in bookings if b.status == "checked_in"}
    arriving = {b.room_id for b in bookings if b.status != "checked_in"}

    tasks = (await session.execute(
        select(HousekeepingTask)
        .where(HousekeepingTask.room_id.in_(ids), or_(
            HousekeepingTask.due_date == today,
            (HousekeepingTask.due_date < today) & HousekeepingTask.status.in_(hk.OPEN_TASK_STATUSES),
        ))
        .options(selectinload(HousekeepingTask.assignee), selectinload(HousekeepingTask.completer))
        .order_by(HousekeepingTask.due_date, HousekeepingTask.id)
    )).scalars().all()
    by_room: dict[int, list[TaskOut]] = {}
    for t in tasks:
        by_room.setdefault(t.room_id, []).append(_task_out(t))

    blocks = {b.room_id: b for b in (await session.execute(
        select(RoomBlock).where(RoomBlock.room_id.in_(ids), RoomBlock.start_date <= today, RoomBlock.end_date > today)
    )).scalars().all()}

    out = []
    for r in rooms:
        guest = in_house.get(r.id)
        blk = blocks.get(r.id)
        out.append(BoardRoom(
            id=r.id, room_number=r.room_number, type=r.room_type, hk_status=r.hk_status,
            availability=r.availability, availability_reason=r.availability_reason,
            occupied=guest is not None, guest_name=booking_response(guest).guest_name if guest else None,
            arrival_today=r.id in arriving,
            departure_today=guest is not None and guest.check_out <= today,
            hk_updated_at=r.hk_updated_at, hk_updated_by_name=r.hk_updater.full_name if r.hk_updater else None,
            tasks=by_room.get(r.id, []),
            block_today=BlockToday(id=blk.id, kind=blk.kind, reason=blk.reason,
                                   start_date=blk.start_date, end_date=blk.end_date) if blk else None,
        ))
    return out


async def _one(session: AsyncSession, room_id: int) -> BoardRoom:
    session.expire_all()
    return (await _board_rooms(session, await local_today(session), room_id))[0]


async def _daily_run(session: AsyncSession, request: Request | None, actor_id: int | None) -> list[int]:
    today = await local_today(session)
    changed = await hk.daily_run(session, today)
    if changed:
        audit.record(session, actor_id=actor_id, action="housekeeping.daily_run", entity="housekeeping",
                     entity_id=None, after={"date": today, "rooms": changed}, request=request)
    await session.commit()
    return changed


async def _room(session: AsyncSession, room_id: int) -> Room:
    room = (await session.execute(select(Room).where(Room.id == room_id, Room.is_active.is_(True)))).scalar_one_or_none()
    if room is None:
        raise errors.room_not_found(room_id)
    return room


async def _assignee(session: AsyncSession, user_id: int | None) -> int | None:
    if user_id is None:
        return None
    ok = (await session.execute(
        select(User.id).where(User.id == user_id, User.is_active.is_(True), User.role.in_(HK_ROLES))
    )).scalar_one_or_none()
    if ok is None:
        raise _rule("INVALID_ASSIGNEE", "Tasks can only be given to active housekeeping staff or managers.")
    return user_id


# ── Board ─────────────────────────────────────────────────────────────────────

@router.get("/housekeeping/board", response_model=HousekeepingBoard,
            dependencies=[Depends(require(Perm.ROOMS_VIEW))])
async def board(request: Request, session: AsyncSession = Depends(get_db)) -> HousekeepingBoard:
    await _daily_run(session, request, actor_id=None)
    today = await local_today(session)
    staff = (await session.execute(
        select(User.id, User.full_name).where(User.is_active.is_(True), User.role.in_(HK_ROLES)).order_by(User.full_name)
    )).all()
    return HousekeepingBoard(
        date=today, rooms=await _board_rooms(session, today), staff=[StaffRef(id=i, name=n) for i, n in staff],
    )


class DailyRunResult(BaseModel):
    rooms: list[int]


@router.post("/housekeeping/daily-run", response_model=DailyRunResult)
async def daily_run(
    request: Request,
    actor: User = Depends(require(Perm.HOUSEKEEPING_UPDATE)),
    session: AsyncSession = Depends(get_db),
) -> DailyRunResult:
    return DailyRunResult(rooms=await _daily_run(session, request, actor.id))


# ── Room status ───────────────────────────────────────────────────────────────

@router.patch("/rooms/{room_id}/housekeeping", response_model=BoardRoom)
async def set_hk_status(
    room_id: int,
    payload: RoomHKUpdate,
    request: Request,
    actor: User = Depends(require(Perm.HOUSEKEEPING_UPDATE)),
    session: AsyncSession = Depends(get_db),
) -> BoardRoom:
    room = await _room(session, room_id)
    today = await local_today(session)
    before = room.hk_status
    hk.set_room_status(room, payload.hk_status, actor.id)

    if payload.hk_status in hk.READY_STATUSES:
        # Clean finishes the cleaning jobs; an inspection waits for "inspected".
        for t in await hk.open_tasks(session, room.id, today):
            if t.kind != "inspection" or payload.hk_status == "inspected":
                hk.finish_task(t, actor.id)
    elif payload.hk_status == "pickup":
        if not any(t.kind == "pickup" for t in await hk.open_tasks(session, room.id, today)):
            session.add(HousekeepingTask(room_id=room.id, kind="pickup", due_date=today, status="open",
                                         created_by=actor.id))

    audit.record(session, actor_id=actor.id, action="room.hk_status", entity="room", entity_id=room.id,
                 before={"hk_status": before}, after={"hk_status": payload.hk_status}, request=request)
    await session.commit()
    return await _one(session, room_id)


@router.patch("/rooms/{room_id}/availability", response_model=BoardRoom)
async def set_availability(
    room_id: int,
    payload: RoomAvailabilityUpdate,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_AVAILABILITY)),
    session: AsyncSession = Depends(get_db),
) -> BoardRoom:
    room = await _room(session, room_id)
    reason = (payload.reason or "").strip() or None
    if payload.availability != "in_service" and not reason:
        raise _rule("REASON_REQUIRED", "Say why the room is out of service (e.g. \"AC broken\").")
    if payload.availability == "in_service":
        reason = None

    before = {"availability": room.availability, "availability_reason": room.availability_reason}
    room.availability, room.availability_reason = payload.availability, reason
    audit.record(session, actor_id=actor.id, action="room.availability", entity="room", entity_id=room.id,
                 before=before, after={"availability": room.availability, "availability_reason": reason},
                 request=request)
    await session.commit()
    return await _one(session, room_id)


# ── Tasks ─────────────────────────────────────────────────────────────────────

@router.post("/housekeeping/tasks", response_model=TaskOut, status_code=status.HTTP_201_CREATED)
async def create_task(
    payload: TaskCreate,
    request: Request,
    actor: User = Depends(require(Perm.HOUSEKEEPING_UPDATE)),
    session: AsyncSession = Depends(get_db),
) -> TaskOut:
    made = await saved_forms.made(session, "hk_task", payload.request_id, actor.id)
    if made is not None:
        return await _load_task(session, made)
    room = await _room(session, payload.room_id)
    today = await local_today(session)
    due = payload.due_date or today
    if due < today:
        raise _rule("INVALID_DATE", "A task can't be due in the past.")
    task = HousekeepingTask(
        room_id=room.id, kind=payload.kind, status="open", due_date=due,
        assigned_to=await _assignee(session, payload.assigned_to),
        notes=(payload.notes or "").strip() or None, created_by=actor.id,
    )
    session.add(task)
    if payload.kind == "pickup" and due == today and room.hk_status in hk.READY_STATUSES:
        hk.set_room_status(room, "pickup", actor.id)
    await session.flush()
    audit.record(session, actor_id=actor.id, action="hk_task.create", entity="hk_task", entity_id=task.id,
                 before=None, after=_task_snapshot(task), request=request)
    saved_forms.remember(session, "hk_task", payload.request_id, actor.id, task.id)
    await session.commit()
    return await _load_task(session, task.id)


async def _load_task(session: AsyncSession, task_id: int) -> TaskOut:
    session.expire_all()
    t = (await session.execute(
        select(HousekeepingTask).where(HousekeepingTask.id == task_id)
        .options(selectinload(HousekeepingTask.assignee), selectinload(HousekeepingTask.completer))
    )).scalar_one()
    return _task_out(t)


@router.patch("/housekeeping/tasks/{task_id}", response_model=TaskOut)
async def update_task(
    task_id: int,
    payload: TaskUpdate,
    request: Request,
    actor: User = Depends(require(Perm.HOUSEKEEPING_UPDATE)),
    session: AsyncSession = Depends(get_db),
) -> TaskOut:
    task = (await session.execute(select(HousekeepingTask).where(HousekeepingTask.id == task_id))).scalar_one_or_none()
    if task is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "TASK_NOT_FOUND", f"Task #{task_id} was not found.")
    before = _task_snapshot(task)
    sent = payload.model_fields_set

    if "assigned_to" in sent:
        task.assigned_to = await _assignee(session, payload.assigned_to)
    if "notes" in sent:
        task.notes = (payload.notes or "").strip() or None

    if payload.status is not None and payload.status != task.status:
        if payload.status not in hk.TASK_TRANSITIONS[task.status]:
            raise _rule("ILLEGAL_STATE_TRANSITION", f"A {task.status.replace('_', ' ')} task can't be changed.")
        if payload.status == "in_progress":
            task.status, task.started_at = "in_progress", datetime.now(timezone.utc)
        elif payload.status == "open":
            task.status, task.started_at = "open", None
        elif payload.status == "cancelled":
            task.status = "cancelled"
        else:
            hk.finish_task(task, actor.id)
            room = await _room(session, task.room_id)
            # Done cleaning makes the room clean; a passed inspection makes it inspected.
            if task.kind == "inspection":
                hk.set_room_status(room, "inspected", actor.id)
            elif room.hk_status != "inspected":
                hk.set_room_status(room, "clean", actor.id)

    audit.record(session, actor_id=actor.id, action="hk_task.update", entity="hk_task", entity_id=task.id,
                 before=before, after=_task_snapshot(task), request=request)
    await session.commit()
    return await _load_task(session, task.id)
