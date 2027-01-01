"""
admin_room_blocks.py — Dated room blocks (out of order / out of service).
Mounted under /api/admin.

  GET    /room-blocks?date_from&date_to&room_id   rooms.view
  POST   /room-blocks                             rooms.availability
  PATCH  /room-blocks/{id}                        rooms.availability
  DELETE /room-blocks/{id}                        rooms.availability

A block can't cover nights that already have an active booking (move the
booking first), can't overlap another block, and can't lie wholly in the past.
Every change is audited.
"""

from __future__ import annotations

from datetime import date, datetime

from fastapi import APIRouter, Depends, Query, Request, Response, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core.clock import local_today
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import RoomBlock, User
from app.services import audit_service as audit
from app.services import saved_forms
from app.services import room_blocks as rb
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-room-blocks"])


class RoomBlockOut(BaseModel):
    id: int
    room_id: int
    room_number: str
    start_date: date
    end_date: date
    kind: str
    reason: str
    created_by_name: str | None = None
    created_at: datetime


class RoomBlockCreate(BaseModel):
    room_id: int
    start_date: date
    end_date: date                      # first day the room is back (like a check-out)
    kind: str = Field(default="out_of_order", pattern="^(out_of_order|out_of_service)$")
    reason: str = Field(max_length=300)
    request_id: saved_forms.RequestId | None = None


class RoomBlockUpdate(BaseModel):
    start_date: date | None = None
    end_date: date | None = None
    kind: str | None = Field(default=None, pattern="^(out_of_order|out_of_service)$")
    reason: str | None = Field(default=None, max_length=300)


def _out(b: RoomBlock) -> RoomBlockOut:
    return RoomBlockOut(
        id=b.id, room_id=b.room_id, room_number=b.room.room_number, start_date=b.start_date, end_date=b.end_date,
        kind=b.kind, reason=b.reason, created_by_name=b.creator.full_name if b.creator else None,
        created_at=b.created_at,
    )


def _snapshot(b: RoomBlock) -> dict:
    return {"room_id": b.room_id, "start_date": b.start_date, "end_date": b.end_date, "kind": b.kind, "reason": b.reason}


def _rule(code: str, message: str, http_status: int = status.HTTP_422_UNPROCESSABLE_ENTITY):
    return errors.api_error(http_status, code, message)


async def _load(session: AsyncSession, block_id: int) -> RoomBlock:
    b = (await session.execute(
        select(RoomBlock).where(RoomBlock.id == block_id)
        .options(selectinload(RoomBlock.room), selectinload(RoomBlock.creator))
        .execution_options(populate_existing=True)
    )).scalar_one_or_none()
    if b is None:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "BLOCK_NOT_FOUND", f"Block #{block_id} was not found.")
    return b


async def _validate(session: AsyncSession, room_id: int, start: date, end: date, reason: str,
                    exclude_id: int | None = None, may_end_today: bool = False) -> str:
    """Check a block's dates against the calendar; returns the cleaned reason."""
    reason = reason.strip()
    if not reason:
        raise _rule("REASON_REQUIRED", "Say why the room is blocked (e.g. \"Painting\").")
    if end <= start:
        raise _rule("INVALID_DATE_RANGE", "The block must end after it starts.")
    today = await local_today(session)
    # Editing may end a running block today ("fixed early"); a new block must cover a future night.
    if end < today or (end == today and not may_end_today):
        raise _rule("INVALID_DATE", "A block can't lie wholly in the past.")

    room = await rb.lock_room(session, room_id)
    if room is None or not room.is_active:
        raise errors.room_not_found(room_id)
    clashing = await rb.bookings_overlapping(session, room_id, start, end)
    if clashing:
        shown = ", ".join(
            f"#{b.id} ({booking_response(b).guest_name}, {b.check_in:%d %b}–{b.check_out:%d %b})" for b in clashing[:3]
        )
        more = f" and {len(clashing) - 3} more" if len(clashing) > 3 else ""
        raise _rule("ROOM_HAS_BOOKINGS",
                    f"Room {room.room_number} has bookings on those dates: {shown}{more}. Move them first.",
                    status.HTTP_409_CONFLICT)
    if await rb.blocks_overlapping(session, room_id, start, end, exclude_id=exclude_id):
        raise _rule("BLOCK_OVERLAP", f"Room {room.room_number} is already blocked on some of those dates.",
                    status.HTTP_409_CONFLICT)
    return reason


async def add_block(session: AsyncSession, payload: RoomBlockCreate, actor: User, request: Request) -> RoomBlock:
    """Check and add a block (not committed). Maintenance tickets close rooms with it too."""
    reason = await _validate(session, payload.room_id, payload.start_date, payload.end_date, payload.reason)
    block = RoomBlock(room_id=payload.room_id, start_date=payload.start_date, end_date=payload.end_date,
                      kind=payload.kind, reason=reason, created_by=actor.id)
    session.add(block)
    try:
        await session.flush()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    audit.record(session, actor_id=actor.id, action="room_block.create", entity="room_block", entity_id=block.id,
                 after=_snapshot(block), request=request)
    return block


async def end_block(session: AsyncSession, block: RoomBlock, actor: User, request: Request) -> None:
    """The room is ready early: end a running block today, drop one that hasn't started (not committed)."""
    today = await local_today(session)
    if block.end_date <= today:
        return
    before = _snapshot(block)
    if block.start_date >= today:
        audit.record(session, actor_id=actor.id, action="room_block.delete", entity="room_block", entity_id=block.id,
                     before=before, request=request)
        await session.delete(block)
    else:
        block.end_date = today
        audit.record(session, actor_id=actor.id, action="room_block.update", entity="room_block", entity_id=block.id,
                     before=before, after=_snapshot(block), request=request)


async def _commit(session: AsyncSession) -> None:
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)


@router.get("/room-blocks", response_model=list[RoomBlockOut], dependencies=[Depends(require(Perm.ROOMS_VIEW))])
async def list_blocks(
    date_from: date | None = Query(default=None),
    date_to: date | None = Query(default=None),
    room_id: int | None = None,
    session: AsyncSession = Depends(get_db),
) -> list[RoomBlockOut]:
    q = (select(RoomBlock).options(selectinload(RoomBlock.room), selectinload(RoomBlock.creator))
         .order_by(RoomBlock.start_date, RoomBlock.room_id))
    if date_from is not None:
        q = q.where(RoomBlock.end_date > date_from)
    if date_to is not None:
        q = q.where(RoomBlock.start_date < date_to)
    if room_id is not None:
        q = q.where(RoomBlock.room_id == room_id)
    return [_out(b) for b in (await session.execute(q)).scalars().all()]


@router.post("/room-blocks", response_model=RoomBlockOut, status_code=status.HTTP_201_CREATED)
async def create_block(
    payload: RoomBlockCreate,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_AVAILABILITY)),
    session: AsyncSession = Depends(get_db),
) -> RoomBlockOut:
    made = await saved_forms.made(session, "room_block", payload.request_id, actor.id)
    if made is not None:
        return _out(await _load(session, made))
    block = await add_block(session, payload, actor, request)
    saved_forms.remember(session, "room_block", payload.request_id, actor.id, block.id)
    await _commit(session)
    return _out(await _load(session, block.id))


@router.patch("/room-blocks/{block_id}", response_model=RoomBlockOut)
async def update_block(
    block_id: int,
    payload: RoomBlockUpdate,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_AVAILABILITY)),
    session: AsyncSession = Depends(get_db),
) -> RoomBlockOut:
    block = await _load(session, block_id)
    before = _snapshot(block)
    start = payload.start_date or block.start_date
    end = payload.end_date or block.end_date
    reason = await _validate(session, block.room_id, start, end,
                             payload.reason if payload.reason is not None else block.reason, exclude_id=block.id,
                             may_end_today=True)
    block.start_date, block.end_date, block.reason = start, end, reason
    if payload.kind is not None:
        block.kind = payload.kind
    audit.record(session, actor_id=actor.id, action="room_block.update", entity="room_block", entity_id=block.id,
                 before=before, after=_snapshot(block), request=request)
    await _commit(session)
    return _out(await _load(session, block.id))


@router.delete("/room-blocks/{block_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_block(
    block_id: int,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_AVAILABILITY)),
    session: AsyncSession = Depends(get_db),
) -> Response:
    block = await _load(session, block_id)
    audit.record(session, actor_id=actor.id, action="room_block.delete", entity="room_block", entity_id=block.id,
                 before=_snapshot(block), request=request)
    await session.delete(block)
    await _commit(session)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
