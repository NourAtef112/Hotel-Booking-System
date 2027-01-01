"""
notifications.py — Each staff member's notification feed.

The feed is a view over audit_log: the actions worth telling someone about,
done by somebody else, that the reader's role cares about. Nothing is copied
per user; notification_state keeps how far each user has read and cleared,
and notification_dismissals the single entries they closed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.core.permissions import Perm, permissions_for
from app.models.models import AuditLog, Booking, HousekeepingTask, MaintenanceTicket, NotificationDismissal, NotificationState, Room
from app.models.user import User
from app.services.guest_display import booking_response

FEED_DAYS = 14
FEED_SIZE = 30
SCAN_LIMIT = 300

# action -> roles holding any of these permissions hear about it
AUDIENCE: dict[str, frozenset[Perm]] = {
    "booking.create": frozenset({Perm.BOOKINGS_STATUS}),
    "booking.status": frozenset({Perm.BOOKINGS_STATUS}),
    "booking.check_in": frozenset({Perm.BOOKINGS_STATUS}),
    "booking.check_out": frozenset({Perm.BOOKINGS_STATUS, Perm.HOUSEKEEPING_UPDATE}),
    "booking.no_show": frozenset({Perm.BOOKINGS_STATUS}),
    "payment.create": frozenset({Perm.PAYMENTS_TAKE}),   # online payments only
    "room.create": frozenset({Perm.BOOKINGS_STATUS, Perm.ROOMS_MANAGE}),
    "room.availability": frozenset({Perm.BOOKINGS_STATUS, Perm.HOUSEKEEPING_UPDATE}),
    "room_block.create": frozenset({Perm.BOOKINGS_STATUS, Perm.HOUSEKEEPING_UPDATE}),
    "ticket.create": frozenset({Perm.MAINTENANCE_MANAGE}),
    "night_audit.close": frozenset({Perm.NIGHT_AUDIT_REOPEN}),
}
# Told only to the person a task is assigned to.
TASK_ACTIONS = ("hk_task.create", "hk_task.update")
# Told to whoever a ticket is given to, and to its reporter when it is finished.
TICKET_CHANGES = ("ticket.update",)
STATUS_WORTH_TELLING = {"confirmed", "cancelled", "rejected", "completed"}
TASK_LABEL = {"departure": "Departure clean", "stayover": "Stay-over clean", "pickup": "Pick-up", "inspection": "Inspection"}


@dataclass
class Item:
    id: int
    kind: str            # matches the dashboard's NotificationType
    title: str
    body: str
    link: str | None
    at: datetime
    read: bool


def actions_for(user: User) -> list[str]:
    perms = permissions_for(user.role)
    return [a for a, need in AUDIENCE.items() if need & perms] + [*TASK_ACTIONS, *TICKET_CHANGES]


def _wanted(e: AuditLog, user: User, tickets: dict[int, int | None]) -> bool:
    if e.action in TASK_ACTIONS:
        return bool(e.after) and e.after.get("assigned_to") == user.id
    if e.action in TICKET_CHANGES:
        after = e.after or {}
        mine = after.get("status") == "done" and tickets.get(e.entity_id) == user.id
        return mine or after.get("assigned_to") == user.id
    if e.action == "booking.status":
        return bool(e.after) and e.after.get("status") in STATUS_WORTH_TELLING
    if e.action == "payment.create":
        return e.user_id is None
    return True


async def get_state(session: AsyncSession, user_id: int) -> NotificationState:
    state = await session.get(NotificationState, user_id)
    return state or NotificationState(user_id=user_id, seen_id=0, cleared_id=0)


async def feed(session: AsyncSession, user: User) -> tuple[list[Item], int, int]:
    """(items newest first, unread count, newest id seen by the scan)."""
    state = await get_state(session, user.id)
    since = datetime.now(timezone.utc) - timedelta(days=FEED_DAYS)
    dismissed = select(NotificationDismissal.audit_id).where(NotificationDismissal.user_id == user.id)
    rows = (await session.execute(
        select(AuditLog)
        .where(
            AuditLog.id > state.cleared_id,
            AuditLog.at > since,
            AuditLog.action.in_(actions_for(user)),
            or_(AuditLog.user_id.is_(None), AuditLog.user_id != user.id),
            AuditLog.id.notin_(dismissed),
        )
        .order_by(AuditLog.id.desc())
        .limit(SCAN_LIMIT)
    )).scalars().all()
    changed = {e.entity_id for e in rows if e.action in TICKET_CHANGES}
    reporters = dict((await session.execute(
        select(MaintenanceTicket.id, MaintenanceTicket.created_by).where(MaintenanceTicket.id.in_(changed))
    )).tuples().all()) if changed else {}
    entries = [e for e in rows if _wanted(e, user, reporters)][:FEED_SIZE]
    items = await _describe(session, entries, state.seen_id)
    return items, sum(1 for i in items if not i.read), (rows[0].id if rows else 0)


def _days(a: str | None, b: str | None) -> str:
    if not a or not b:
        return ""
    da, db = date.fromisoformat(a), date.fromisoformat(b)
    return f"{da:%d %b}–{db:%d %b}"


async def _describe(session: AsyncSession, entries: list[AuditLog], seen_id: int) -> list[Item]:
    booking_ids = {e.entity_id for e in entries if e.entity == "booking" and e.entity_id}
    task_ids = {e.entity_id for e in entries if e.entity == "hk_task" and e.entity_id}
    actor_ids = {e.user_id for e in entries if e.user_id}

    bookings = {b.id: b for b in (await session.execute(
        select(Booking).where(Booking.id.in_(booking_ids))
        .options(selectinload(Booking.user), selectinload(Booking.guest), selectinload(Booking.room))
    )).scalars().all()} if booking_ids else {}
    tasks = {t.id: t for t in (await session.execute(
        select(HousekeepingTask).where(HousekeepingTask.id.in_(task_ids)).options(selectinload(HousekeepingTask.room))
    )).scalars().all()} if task_ids else {}
    ticket_ids = {e.entity_id for e in entries if e.entity == "ticket"}
    tickets = {t.id: t for t in (await session.execute(
        select(MaintenanceTicket).where(MaintenanceTicket.id.in_(ticket_ids)).options(selectinload(MaintenanceTicket.room))
    )).scalars().all()} if ticket_ids else {}
    room_ids = {e.entity_id for e in entries if e.entity == "room" and e.entity_id}
    room_ids |= {(e.after or {}).get("room_id") for e in entries if e.entity == "room_block"} - {None}
    rooms = {r.id: r for r in (await session.execute(select(Room).where(Room.id.in_(room_ids)))).scalars().all()} if room_ids else {}
    actors = {u.id: u.full_name for u in (await session.execute(select(User).where(User.id.in_(actor_ids)))).scalars().all()} if actor_ids else {}

    out: list[Item] = []
    for e in entries:
        after = e.after or {}
        by = f" · by {actors[e.user_id]}" if e.user_id in actors else ""
        kind, title, body, link = "new_booking", e.action, "", None

        if e.entity == "booking":
            b = bookings.get(e.entity_id)
            who = f"#{e.entity_id}"
            if b is not None:
                who = f"#{b.id} · {booking_response(b).guest_name} · Room {b.room.room_number if b.room else b.room_id}"
                who += f" · {b.check_in:%d %b}–{b.check_out:%d %b}"
            link = f"/admin/bookings?open={e.entity_id}"
            if e.action == "booking.create":
                website = after.get("source") == "website"
                kind, title = "new_booking", "New booking request" if website else "New booking"
                body = who + ("" if website else by)
            elif e.action == "booking.status":
                status = after.get("status")
                kind = {"confirmed": "booking_confirmed", "completed": "booking_completed"}.get(status, "booking_cancelled")
                title = {"confirmed": "Booking confirmed", "completed": "Booking completed",
                         "cancelled": "Booking cancelled", "rejected": "Booking rejected"}.get(status, "Booking changed")
                body = who + by
            elif e.action == "booking.check_in":
                kind, title, body = "booking_confirmed", "Guest checked in", who + by
            elif e.action == "booking.check_out":
                kind, title = "needs_cleaning", "Guest checked out"
                body = who + " · room needs cleaning" + by
            elif e.action == "payment.create":
                kind, title = "booking_completed", "Online payment received"
                body = f"{after.get('amount', 0):,.0f} EGP · {who}"
            elif e.action == "booking.no_show":
                kind, title, body = "booking_cancelled", "No-show", who + by

        elif e.entity == "room":
            r = rooms.get(e.entity_id)
            name = f"Room {r.room_number}" if r else f"Room #{e.entity_id}"
            link = "/admin/housekeeping"
            if e.action == "room.create":
                kind, title, body, link = "new_room", "Room added", name + by, "/admin/rooms"
            else:
                out_now = after.get("availability") not in (None, "in_service")
                kind = "room_out" if out_now else "booking_completed"
                title = "Room out of order" if after.get("availability") == "out_of_order" else (
                    "Room out of service" if out_now else "Room back in service")
                reason = after.get("availability_reason")
                body = name + (f" · {reason}" if out_now and reason else "") + by

        elif e.entity == "room_block":
            r = rooms.get(after.get("room_id"))
            name = f"Room {r.room_number}" if r else "A room"
            kind, title, link = "room_out", "Room blocked", "/admin/calendar"
            body = f"{name} · {_days(after.get('start_date'), after.get('end_date'))} · {after.get('reason', '')}{by}"

        elif e.entity == "hk_task":
            t = tasks.get(e.entity_id)
            kind, title, link = "task", "Task assigned to you", "/admin/housekeeping"
            if t is not None:
                body = f"Room {t.room.room_number if t.room else t.room_id} · {TASK_LABEL.get(t.kind, t.kind)}"
                body += (f" · {t.notes}" if t.notes else "") + by
            else:
                body = "The task was removed" + by

        elif e.entity == "ticket":
            t = tickets.get(e.entity_id)
            kind, link = "task", f"/admin/maintenance?open={e.entity_id}"
            if e.action == "ticket.create":
                title = "Urgent repair reported" if after.get("priority") == "urgent" else "Repair reported"
            elif after.get("status") == "done":
                kind, title = "booking_completed", "Repair finished"
            else:
                title = "Repair assigned to you"
            body = (f"Room {t.room.room_number} · {t.title}" if t else f"Ticket #{e.entity_id}") + by

        elif e.entity == "night_audit":
            kind, title, link = "booking_completed", "Day closed", "/admin/night-audit"
            body = f"{date.fromisoformat(after['date']):%d %b %Y}" + (f" · {after['notes']}" if after.get("notes") else "") + by

        out.append(Item(id=e.id, kind=kind, title=title, body=body, link=link, at=e.at, read=e.id <= seen_id))
    return out


async def _save_state(session: AsyncSession, user_id: int, **values: int) -> None:
    stmt = insert(NotificationState).values(user_id=user_id, **values)
    cols = NotificationState.__table__.c
    # GREATEST: a marker never moves backwards (two tabs racing).
    updates = {k: func.greatest(cols[k], stmt.excluded[k]) for k in values}
    await session.execute(stmt.on_conflict_do_update(
        index_elements=["user_id"], set_={**updates, "updated_at": func.now()}))


async def mark_read(session: AsyncSession, user_id: int, up_to: int) -> None:
    await _save_state(session, user_id, seen_id=up_to)


async def clear(session: AsyncSession, user_id: int, up_to: int) -> None:
    await _save_state(session, user_id, seen_id=up_to, cleared_id=up_to)


async def dismiss(session: AsyncSession, user_id: int, audit_id: int) -> None:
    await session.execute(
        insert(NotificationDismissal).values(user_id=user_id, audit_id=audit_id).on_conflict_do_nothing()
    )
