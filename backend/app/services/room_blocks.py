"""
room_blocks.py — Dated room blocks and what they mean for bookings.

A room can't be sold on a day when
  * a block covers it (room_blocks, dated), or
  * it is switched out of order right now (rooms.availability, item 8; it has
    no end date, so it covers every day until switched back).

Blocks vs bookings is checked here, while holding the room's row lock
(SELECT ... FOR UPDATE): every booking write and every block write for a room
queues on that lock, so a block and a booking can't both slip in. Bookings vs
bookings is still enforced by the bookings_no_overlap constraint.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import select, union
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.models import Booking, Room, RoomBlock
from app.services.booking_service import ACTIVE_STATUSES


class RoomBlockedError(Exception):
    def __init__(self, block: RoomBlock):
        super().__init__(block.reason)
        self.block = block


async def lock_room(session: AsyncSession, room_id: int) -> Room | None:
    return (await session.execute(select(Room).where(Room.id == room_id).with_for_update())).scalar_one_or_none()


async def blocks_overlapping(session: AsyncSession, room_id: int, start: date, end: date,
                             exclude_id: int | None = None) -> list[RoomBlock]:
    q = select(RoomBlock).where(
        RoomBlock.room_id == room_id, RoomBlock.start_date < end, RoomBlock.end_date > start,
    ).order_by(RoomBlock.start_date)
    if exclude_id is not None:
        q = q.where(RoomBlock.id != exclude_id)
    return list((await session.execute(q)).scalars().all())


async def ensure_not_blocked(session: AsyncSession, room_id: int, start: date, end: date) -> None:
    """Lock the room, then refuse [start, end) if a block covers any of it."""
    await lock_room(session, room_id)
    blocks = await blocks_overlapping(session, room_id, start, end)
    if blocks:
        raise RoomBlockedError(blocks[0])


async def block_on(session: AsyncSession, room_id: int, day: date) -> RoomBlock | None:
    blocks = await blocks_overlapping(session, room_id, day, date.fromordinal(day.toordinal() + 1))
    return blocks[0] if blocks else None


async def bookings_overlapping(session: AsyncSession, room_id: int, start: date, end: date) -> list[Booking]:
    return list((await session.execute(
        select(Booking).where(
            Booking.room_id == room_id, Booking.status.in_(ACTIVE_STATUSES),
            Booking.check_in < end, Booking.check_out > start,
        ).order_by(Booking.check_in).options(selectinload(Booking.user), selectinload(Booking.guest))
    )).scalars().all())


async def unavailable_room_ids(session: AsyncSession, start: date, end: date) -> set[int]:
    """Rooms that can't be sold for any night in [start, end)."""
    q = union(
        select(Booking.room_id).where(
            Booking.status.in_(ACTIVE_STATUSES), Booking.check_in < end, Booking.check_out > start),
        select(RoomBlock.room_id).where(RoomBlock.start_date < end, RoomBlock.end_date > start),
        select(Room.id).where((Room.availability != "in_service") | Room.is_active.is_(False)),
    )
    return set((await session.execute(q)).scalars().all())
