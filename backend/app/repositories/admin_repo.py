"""
admin_repo.py — Data access layer for Admin operations.

Handles direct PostgreSQL queries for:
  - Listing all bookings (with pagination)
  - Creating rooms
  - Creating manual (admin-initiated) bookings

Architecture rules:
  - ONLY database queries live here — no HTTP, no business logic.
  - Session is always injected from outside (FastAPI dependency injection).
  - Uses AsyncSession + SQLAlchemy Core select() to match the project pattern.
  - Transaction commit is the caller's responsibility (service / route layer).
"""

from __future__ import annotations

from typing import List, Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.booking import Booking
from app.models.room import Room


# ---------------------------------------------------------------------------
# AdminRepository — class-based wrapper around async DB operations
# ---------------------------------------------------------------------------


class AdminRepository:
    """
    Encapsulates all admin-facing database operations.

    Usage (inside a FastAPI route):
        async def my_route(db: AsyncSession = Depends(get_db)):
            repo = AdminRepository(db)
            bookings = await repo.get_all_bookings()
    """

    def __init__(self, db: AsyncSession) -> None:
        """Store the injected async session for use in all query methods."""
        self.db = db

    # ------------------------------------------------------------------
    # READ
    # ------------------------------------------------------------------

    async def get_all_rooms(self, skip: int = 0, limit: int = 200) -> List[Room]:
        stmt = select(Room).where(Room.is_active == True).offset(skip).limit(limit)
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    async def get_room(self, room_id: int) -> Optional[Room]:
        result = await self.db.execute(select(Room).where(Room.id == room_id))
        return result.scalar_one_or_none()

    async def get_all_bookings(
        self, skip: int = 0, limit: int = 100
    ) -> List[Booking]:
        """
        Return a paginated list of all bookings in the system.

        Args:
            skip:  Number of records to skip (offset for pagination).
            limit: Maximum number of records to return (capped at 100).

        Returns:
            List of Booking ORM objects.
        """
        stmt = (
            select(Booking)
            .options(selectinload(Booking.user), selectinload(Booking.guest))  # async can't lazy-load
            .offset(skip)
            .limit(limit)
        )
        result = await self.db.execute(stmt)
        return list(result.scalars().all())

    # ------------------------------------------------------------------
    # CREATE — Room
    # ------------------------------------------------------------------

    async def create_room(self, room_data: dict) -> Room:
        """
        Insert a new Room record into PostgreSQL.

        Args:
            room_data: Dict of column values matching the Room model fields.
                       Caller is responsible for mapping API field names to
                       ORM field names (e.g. 'type' → 'room_type').

        Returns:
            The freshly created Room object with its database-generated id.
        """
        new_room = Room(**room_data)
        self.db.add(new_room)
        await self.db.flush()           # writes SQL INSERT, keeps transaction open
        await self.db.refresh(new_room) # reloads generated id + server defaults
        return new_room

    # ------------------------------------------------------------------
    # CREATE — Manual Booking
    # ------------------------------------------------------------------

    async def get_booking_with_user(self, booking_id: int) -> Optional[Booking]:
        """Load a booking with its user eagerly loaded.

        Async SQLAlchemy cannot lazy-load relationships, so any code that reads
        booking.user after a write must reload through this method.
        """
        result = await self.db.execute(
            select(Booking)
            .where(Booking.id == booking_id)
            .options(selectinload(Booking.user), selectinload(Booking.guest))
            .execution_options(populate_existing=True)
        )
        return result.scalar_one_or_none()

    async def update_booking_status(self, booking_id: int, new_status: str) -> Optional[Booking]:
        """
        Update the status of an existing booking.

        Returns the updated Booking, or None if not found.
        """
        result = await self.db.execute(select(Booking).where(Booking.id == booking_id))
        booking = result.scalar_one_or_none()
        if booking is None:
            return None
        booking.status = new_status
        await self.db.flush()
        return await self.get_booking_with_user(booking_id)

    async def update_booking(self, booking_id: int, fields: dict) -> Optional[Booking]:
        """Update editable fields (dates, guest name) on an existing booking."""
        from datetime import date as _date
        result = await self.db.execute(select(Booking).where(Booking.id == booking_id))
        booking = result.scalar_one_or_none()
        if booking is None:
            return None
        if "check_in" in fields:
            booking.check_in = fields["check_in"]
        if "check_out" in fields:
            booking.check_out = fields["check_out"]
        if "room_id" in fields:
            booking.room_id = fields["room_id"]
        if "special_requests" in fields:
            booking.special_requests = fields["special_requests"]
        await self.db.flush()
        return await self.get_booking_with_user(booking_id)

    async def update_room(self, room_id: int, fields: dict) -> Optional[Room]:
        """Update editable fields on an existing room."""
        result = await self.db.execute(select(Room).where(Room.id == room_id))
        room = result.scalar_one_or_none()
        if room is None:
            return None
        if "room_number" in fields:
            room.room_number = fields["room_number"]
        if "room_type" in fields:
            room.room_type = fields["room_type"]
        if "price_per_night" in fields:
            room.price_per_night = fields["price_per_night"]
        await self.db.flush()
        await self.db.refresh(room)
        return room

    async def soft_delete_room(self, room_id: int) -> Optional[Room]:
        """Soft-delete a room by setting is_active = False."""
        result = await self.db.execute(select(Room).where(Room.id == room_id))
        room = result.scalar_one_or_none()
        if room is None:
            return None
        room.is_active = False
        await self.db.flush()
        await self.db.refresh(room)
        return room

    async def create_manual_booking(self, booking_data: dict) -> Booking:
        """
        Insert a new Booking record on behalf of an admin.

        Args:
            booking_data: Dict of column values matching the Booking model fields.
                          Caller must supply all NOT NULL columns:
                            user_id, room_id, check_in, check_out,
                            total_price, and optionally status / special_requests.

        Returns:
            The freshly created Booking object with its database-generated id.
        """
        new_booking = Booking(**booking_data)
        self.db.add(new_booking)
        await self.db.flush()              # writes SQL INSERT, keeps transaction open
        await self.db.refresh(new_booking) # reloads generated id + server defaults
        return new_booking
