"""
admin_maintenance.py — Repair tickets. Mounted under /api/admin.

  GET   /maintenance/tickets?view&room_id    maintenance.view
  POST  /maintenance/tickets                 maintenance.report  (closing the room too: rooms.availability)
  PATCH /maintenance/tickets/{id}            maintenance.manage
  POST  /maintenance/tickets/{id}/block      rooms.availability

A ticket can close its room with a room block, under the same rules as any
block (no bookings on those nights). Finishing the ticket can open the room
again. A finished or cancelled ticket can be reopened. Every change is audited.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.admin_room_blocks import RoomBlockCreate, add_block, end_block
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import ROLE_PERMISSIONS, Perm, has_perm
from app.models.models import MaintenanceTicket as Ticket, Room, RoomBlock, User
from app.schemas.housekeeping import StaffRef
from app.services import audit_service as audit
from app.services import saved_forms

router = APIRouter(tags=["admin-maintenance"])

FIXER_ROLES = tuple(r for r, perms in ROLE_PERMISSIONS.items() if Perm.MAINTENANCE_MANAGE in perms)
OPEN = ("open", "in_progress")
DONE_SHOWN = 100

Priority = Literal["low", "normal", "high", "urgent"]
Status = Literal["open", "in_progress", "done", "cancelled"]


class TicketBlock(BaseModel):
    id: int
    start_date: date
    end_date: date
    kind: str
    ended: bool


class TicketOut(BaseModel):
    id: int
    room_id: int
    room_number: str
    title: str
    details: str | None
    priority: Priority
    status: Status
    assigned_to: int | None
    assigned_to_name: str | None
    block: TicketBlock | None
    resolution: str | None
    created_by_name: str | None
    created_at: datetime
    started_at: datetime | None
    completed_at: datetime | None
    completed_by_name: str | None


class TicketList(BaseModel):
    items: list[TicketOut]
    open: int
    done: int
    staff: list[StaffRef]


class BlockDates(BaseModel):
    start_date: date
    end_date: date  # first day the room is back
    kind: Literal["out_of_order", "out_of_service"] = "out_of_order"


class TicketCreate(BaseModel):
    room_id: int
    title: str = Field(max_length=120)
    details: str | None = Field(default=None, max_length=2000)
    priority: Priority = "normal"
    block: BlockDates | None = None
    request_id: saved_forms.RequestId | None = None


class TicketUpdate(BaseModel):
    title: str | None = Field(default=None, max_length=120)
    details: str | None = Field(default=None, max_length=2000)
    priority: Priority | None = None
    status: Status | None = None
    assigned_to: int | None = None
    resolution: str | None = Field(default=None, max_length=500)
    open_room: bool = False  # with status "done": end the ticket's room block


def _rule(code: str, message: str, http_status: int = status.HTTP_422_UNPROCESSABLE_ENTITY):
    return errors.api_error(http_status, code, message)


def _snapshot(t: Ticket) -> dict:
    return {"room_id": t.room_id, "title": t.title, "details": t.details, "priority": t.priority, "status": t.status,
            "assigned_to": t.assigned_to, "block_id": t.block_id, "resolution": t.resolution}


def _out(t: Ticket, today: date) -> TicketOut:
    def name(u: User | None) -> str | None:
        return u.full_name if u else None
    b = t.block
    return TicketOut(
        id=t.id, room_id=t.room_id, room_number=t.room.room_number, title=t.title, details=t.details,
        priority=t.priority, status=t.status, assigned_to=t.assigned_to, assigned_to_name=name(t.assignee),
        block=TicketBlock(id=b.id, start_date=b.start_date, end_date=b.end_date, kind=b.kind,
                          ended=b.end_date <= today) if b else None,
        resolution=t.resolution, created_by_name=name(t.creator), created_at=t.created_at, started_at=t.started_at,
        completed_at=t.completed_at, completed_by_name=name(t.completer),
    )


def _query():
    return select(Ticket).options(*(selectinload(r) for r in (
        Ticket.room, Ticket.block, Ticket.assignee, Ticket.creator, Ticket.completer)))


async def _load(session: AsyncSession, ticket_id: int, *, lock: bool = False) -> Ticket:
    q = _query().where(Ticket.id == ticket_id).execution_options(populate_existing=True)
    t = (await session.execute(q.with_for_update(of=Ticket) if lock else q)).scalar_one_or_none()
    if t is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "TICKET_NOT_FOUND", f"Ticket #{ticket_id} was not found.")
    return t


async def _save(session: AsyncSession, ticket_id: int) -> TicketOut:
    await session.commit()
    return _out(await _load(session, ticket_id), await local_today(session))


async def _close_room(session: AsyncSession, t: Ticket, dates: BlockDates, actor: User, request: Request) -> RoomBlock:
    block = await add_block(session, RoomBlockCreate(room_id=t.room_id, reason=t.title, **dates.model_dump()),
                            actor, request)
    t.block_id = block.id
    return block


@router.get("/maintenance/tickets", response_model=TicketList, dependencies=[Depends(require(Perm.MAINTENANCE_VIEW))])
async def list_tickets(
    view: Literal["open", "done"] = "open",
    room_id: int | None = Query(default=None),
    session: AsyncSession = Depends(get_db),
) -> TicketList:
    mine = [Ticket.room_id == room_id] if room_id is not None else []
    is_open = Ticket.status.in_(OPEN)
    open_count, done_count = (await session.execute(
        select(func.count().filter(is_open), func.count().filter(~is_open)).select_from(Ticket).where(*mine)
    )).one()
    q = _query().where(*mine)
    if view == "open":
        # The database enum runs from low to urgent.
        q = q.where(is_open).order_by(Ticket.priority.desc(), Ticket.created_at, Ticket.id)
    else:
        q = q.where(~is_open).order_by(Ticket.completed_at.desc(), Ticket.id.desc()).limit(DONE_SHOWN)
    today = await local_today(session)
    staff = (await session.execute(
        select(User.id, User.full_name).where(User.is_active.is_(True), User.role.in_(FIXER_ROLES)).order_by(User.full_name)
    )).all()
    return TicketList(items=[_out(t, today) for t in (await session.execute(q)).scalars()],
                      open=open_count, done=done_count, staff=[StaffRef(id=i, name=n) for i, n in staff])


@router.post("/maintenance/tickets", response_model=TicketOut, status_code=status.HTTP_201_CREATED)
async def create_ticket(
    payload: TicketCreate,
    request: Request,
    actor: User = Depends(require(Perm.MAINTENANCE_REPORT)),
    session: AsyncSession = Depends(get_db),
) -> TicketOut:
    title = payload.title.strip()
    if not title:
        raise _rule("TITLE_REQUIRED", "Say what is broken (e.g. \"AC not cooling\").")
    if payload.block is not None and not has_perm(actor.role, Perm.ROOMS_AVAILABILITY):
        raise _rule("FORBIDDEN", "Only maintenance and managers can close a room.", status.HTTP_403_FORBIDDEN)
    made = await saved_forms.made(session, "ticket", payload.request_id, actor.id)
    if made is not None:
        return await _save(session, made)
    room = (await session.execute(
        select(Room.id).where(Room.id == payload.room_id, Room.is_active.is_(True)))).scalar_one_or_none()
    if room is None:
        raise errors.room_not_found(payload.room_id)
    t = Ticket(room_id=room, title=title, details=(payload.details or "").strip() or None, priority=payload.priority,
               status="open", created_by=actor.id)
    session.add(t)
    if payload.block is not None:
        await _close_room(session, t, payload.block, actor, request)
    await session.flush()
    audit.record(session, actor_id=actor.id, action="ticket.create", entity="ticket", entity_id=t.id,
                 after=_snapshot(t), request=request)
    saved_forms.remember(session, "ticket", payload.request_id, actor.id, t.id)
    return await _save(session, t.id)


@router.patch("/maintenance/tickets/{ticket_id}", response_model=TicketOut)
async def update_ticket(
    ticket_id: int,
    payload: TicketUpdate,
    request: Request,
    actor: User = Depends(require(Perm.MAINTENANCE_MANAGE)),
    session: AsyncSession = Depends(get_db),
) -> TicketOut:
    t = await _load(session, ticket_id, lock=True)
    before = _snapshot(t)
    sent = payload.model_fields_set

    if payload.title is not None:
        if not payload.title.strip():
            raise _rule("TITLE_REQUIRED", "Say what is broken (e.g. \"AC not cooling\").")
        t.title = payload.title.strip()
    if "details" in sent:
        t.details = (payload.details or "").strip() or None
    if payload.priority is not None:
        t.priority = payload.priority
    if "resolution" in sent:
        t.resolution = (payload.resolution or "").strip() or None
    if "assigned_to" in sent and payload.assigned_to != t.assigned_to:
        if payload.assigned_to is not None and (await session.execute(
            select(User.id).where(User.id == payload.assigned_to, User.is_active.is_(True), User.role.in_(FIXER_ROLES))
        )).scalar_one_or_none() is None:
            raise _rule("INVALID_ASSIGNEE", "Tickets can only be given to active maintenance staff or managers.")
        t.assigned_to = payload.assigned_to

    if payload.status is not None and payload.status != t.status:
        now = datetime.now(timezone.utc)
        t.status = payload.status
        if payload.status in OPEN:
            t.completed_at = t.completed_by = None
            t.started_at = (t.started_at or now) if payload.status == "in_progress" else None
        else:
            t.completed_at, t.completed_by = now, actor.id
        if payload.status == "in_progress" and t.assigned_to is None:
            t.assigned_to = actor.id  # whoever starts it has it
    if payload.open_room and t.status == "done" and t.block is not None:
        await end_block(session, t.block, actor, request)

    await session.flush()
    await session.refresh(t, ["block_id"])  # a dropped block clears it
    after = _snapshot(t)
    if after != before:
        audit.record(session, actor_id=actor.id, action="ticket.update", entity="ticket", entity_id=t.id,
                     before=before, after=after, request=request)
    return await _save(session, ticket_id)


@router.post("/maintenance/tickets/{ticket_id}/block", response_model=TicketOut)
async def close_room(
    ticket_id: int,
    payload: BlockDates,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_AVAILABILITY)),
    session: AsyncSession = Depends(get_db),
) -> TicketOut:
    t = await _load(session, ticket_id, lock=True)
    if t.status not in OPEN:
        raise _rule("TICKET_CLOSED", "This ticket is finished. Reopen it first.", status.HTTP_409_CONFLICT)
    if t.block is not None and t.block.end_date > await local_today(session):
        raise _rule("ALREADY_BLOCKED", "This ticket already closes the room. Change the dates on the calendar.",
                    status.HTTP_409_CONFLICT)
    before = _snapshot(t)
    await _close_room(session, t, payload, actor, request)
    audit.record(session, actor_id=actor.id, action="ticket.update", entity="ticket", entity_id=t.id,
                 before=before, after=_snapshot(t), request=request)
    return await _save(session, ticket_id)
