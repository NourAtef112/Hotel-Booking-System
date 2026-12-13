"""
housekeeping_service.py — Room cleaning status and housekeeping tasks.

Rules:
  * Check-out makes the room dirty and opens a departure clean for today.
  * Every day, each room whose guest stays another night becomes dirty with a
    stay-over clean (daily_run). It is safe to run any number of times: a task
    per room, day and kind is unique, and a room is only marked dirty when its
    task is created, so a room cleaned after the run stays clean.
  * Finishing a task makes the room clean (an inspection makes it inspected),
    and marking a room clean or inspected finishes its open tasks.
  * Asking for a pickup (a quick tidy) opens a pickup task.
"""

from __future__ import annotations

from datetime import date, datetime, timezone

from sqlalchemy import and_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Booking, HousekeepingTask, Room

HK_STATUSES = ("clean", "dirty", "inspected", "pickup")
READY_STATUSES = frozenset({"clean", "inspected"})
AVAILABILITIES = ("in_service", "out_of_order", "out_of_service")
TASK_KINDS = ("departure", "stayover", "pickup", "inspection")
STAFF_TASK_KINDS = ("pickup", "inspection")
TASK_STATUSES = ("open", "in_progress", "done", "cancelled")
OPEN_TASK_STATUSES = ("open", "in_progress")

TASK_TRANSITIONS: dict[str, frozenset[str]] = {
    "open": frozenset({"in_progress", "done", "cancelled"}),
    "in_progress": frozenset({"open", "done", "cancelled"}),
    "done": frozenset(),
    "cancelled": frozenset(),
}

_AUTO_TASK_INDEX = dict(
    index_elements=["room_id", "due_date", "kind"],
    index_where=HousekeepingTask.kind.in_(("departure", "stayover")),
)


def _now() -> datetime:
    return datetime.now(timezone.utc)


def set_room_status(room: Room, hk_status: str, actor_id: int | None) -> None:
    room.hk_status = hk_status
    room.hk_updated_at = _now()
    room.hk_updated_by = actor_id


async def open_tasks(session: AsyncSession, room_id: int, today: date) -> list[HousekeepingTask]:
    return list((await session.execute(
        select(HousekeepingTask).where(
            HousekeepingTask.room_id == room_id,
            HousekeepingTask.status.in_(OPEN_TASK_STATUSES),
            HousekeepingTask.due_date <= today,
        )
    )).scalars().all())


def finish_task(task: HousekeepingTask, actor_id: int | None) -> None:
    task.status = "done"
    task.completed_at = _now()
    task.completed_by = actor_id


async def on_check_out(session: AsyncSession, room: Room, booking_id: int, today: date, actor_id: int | None) -> None:
    """The guest left: the room needs a departure clean today (replaces a stay-over clean)."""
    set_room_status(room, "dirty", actor_id)
    await session.execute(
        update(HousekeepingTask)
        .where(
            HousekeepingTask.room_id == room.id,
            HousekeepingTask.due_date == today,
            HousekeepingTask.kind == "stayover",
            HousekeepingTask.status.in_(OPEN_TASK_STATUSES),
        )
        .values(status="cancelled")
    )
    await session.execute(
        insert(HousekeepingTask)
        .values(room_id=room.id, booking_id=booking_id, kind="departure", due_date=today,
                status="open", created_by=actor_id)
        .on_conflict_do_update(**_AUTO_TASK_INDEX, set_={"status": "open", "booking_id": booking_id,
                                                         "completed_at": None, "completed_by": None})
    )


async def daily_run(session: AsyncSession, today: date) -> list[int]:
    """Open today's stay-over cleans and mark those rooms dirty. Returns the room ids it changed.

    A guest staying another night: checked in before today and leaving after today.
    """
    stays = (await session.execute(
        select(Booking.room_id, Booking.id).where(
            Booking.status == "checked_in", Booking.check_in < today, Booking.check_out > today,
        )
    )).all()
    if not stays:
        return []
    created = (await session.execute(
        insert(HousekeepingTask)
        .values([{"room_id": r, "booking_id": b, "kind": "stayover", "due_date": today, "status": "open"}
                 for r, b in stays])
        .on_conflict_do_nothing(**_AUTO_TASK_INDEX)
        .returning(HousekeepingTask.room_id)
    )).scalars().all()
    if created:
        await session.execute(
            update(Room)
            .where(and_(Room.id.in_(created), Room.hk_status != "dirty"))
            .values(hk_status="dirty", hk_updated_at=_now(), hk_updated_by=None)
        )
    return list(created)
