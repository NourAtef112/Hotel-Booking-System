"""
sql_booking_repository.py — SQLAlchemy async implementation of IBookingRepository.

MockBookingRepository stays untouched for unit tests.
This class is injected in the real FastAPI routes via the get_db dependency.
"""

from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import Booking, Room, RoomBlock, User
from app.repositories.booking_repository import BookingData, RoomData
from app.repositories.guest_repo import GuestRepository
from app.services.booking_service import ACTIVE_STATUSES


class SQLBookingRepository:
    """Async SQLAlchemy implementation of IBookingRepository."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # ── Rooms ──────────────────────────────────────────────────────────────────

    async def get_room(self, room_id: int) -> Optional[RoomData]:
        result = await self._session.execute(select(Room).where(Room.id == room_id))
        room = result.scalar_one_or_none()
        return self._room_to_data(room) if room else None

    async def get_room_by_id(self, room_id: int) -> Optional[RoomData]:
        return await self.get_room(room_id)

    async def get_all_rooms(self) -> list[RoomData]:
        result = await self._session.execute(
            select(Room).where(Room.is_active.is_(True))
        )
        return [self._room_to_data(r) for r in result.scalars().all()]

    # ── Bookings ────────────────────────────────────────────────────────────────

    async def get_overlapping_bookings(
        self, room_id: int, check_in: date, check_out: date
    ) -> list[BookingData]:
        """Return active bookings for the room that overlap with [check_in, check_out).

        Concurrency: first locks the room row (SELECT ... FOR UPDATE). Every booking
        attempt for the same room queues on that lock until the previous transaction
        commits, so the overlap query below always sees the latest bookings. Locking
        only the booking rows is not enough: when no conflicting booking exists yet
        there is nothing to lock, and two requests could both insert (phantom rows).
        The bookings_no_overlap exclusion constraint is the final backstop.
        """
        await self._session.execute(
            select(Room.id).where(Room.id == room_id).with_for_update()
        )
        result = await self._session.execute(
            select(Booking)
            .where(Booking.room_id == room_id)
            .where(Booking.status.in_(ACTIVE_STATUSES))
            .with_for_update()
        )
        bookings = result.scalars().all()
        return [
            self._booking_to_data(b)
            for b in bookings
            if b.check_in < check_out and check_in < b.check_out
        ]

    async def get_blocks(self, room_id: int, check_in: date, check_out: date) -> list[RoomBlock]:
        """Room blocks overlapping [check_in, check_out). Call after get_overlapping_bookings,
        which has already locked the room row, so a block can't appear in between."""
        result = await self._session.execute(
            select(RoomBlock).where(
                RoomBlock.room_id == room_id,
                RoomBlock.start_date < check_out,
                RoomBlock.end_date > check_in,
            )
        )
        return list(result.scalars().all())

    async def get_bookings_for_room(self, room_id: int) -> list[BookingData]:
        result = await self._session.execute(
            select(Booking)
            .where(Booking.room_id == room_id)
            .where(Booking.status.in_(ACTIVE_STATUSES))
        )
        return [self._booking_to_data(b) for b in result.scalars().all()]

    async def create_booking(self, data: dict) -> BookingData:
        guest_id = await self._link_guest(data)
        booking = Booking(
            user_id=data["user_id"],
            guest_id=guest_id,
            created_by=data.get("created_by"),
            room_id=data["room_id"],
            check_in=data["start_date"],
            check_out=data["end_date"],
            status=data["status"],
            total_price=data["total_cost"],
            special_requests=data.get("special_requests"),
            phone_number=data.get("phone_number"),
            university_id=data.get("university_id"),
            national_id=data.get("national_id"),
        )
        self._session.add(booking)
        await self._session.flush()
        await self._session.refresh(booking)
        return self._booking_to_data(booking)

    async def _link_guest(self, data: dict) -> Optional[int]:
        """Find or create the guest profile for a guest-site booking, so staff
        see one record per person however they booked."""
        user = (await self._session.execute(
            select(User).where(User.id == data["user_id"])
        )).scalar_one_or_none()
        if user is None:
            return None
        guest = await GuestRepository(self._session).find_or_create(
            full_name=user.full_name,
            email=user.email,
            phone=data.get("phone_number"),
            university_id=data.get("university_id"),
            national_id=data.get("national_id"),
            user_id=user.id,
        )
        return guest.id

    async def get_booking_by_id(self, booking_id: int) -> Optional[BookingData]:
        result = await self._session.execute(
            select(Booking).where(Booking.id == booking_id)
        )
        booking = result.scalar_one_or_none()
        return self._booking_to_data(booking) if booking else None

    async def update_booking_status(
        self, booking_id: int, status: str
    ) -> Optional[BookingData]:
        result = await self._session.execute(
            select(Booking).where(Booking.id == booking_id)
        )
        booking = result.scalar_one_or_none()
        if booking:
            booking.status = status
            await self._session.flush()
        return self._booking_to_data(booking) if booking else None

    async def get_bookings_for_user(self, user_id: int) -> list[BookingData]:
        result = await self._session.execute(
            select(Booking).where(Booking.user_id == user_id)
        )
        return [self._booking_to_data(b) for b in result.scalars().all()]

    async def get_bookings_by_user(self, user_id: int) -> list[BookingData]:
        return await self.get_bookings_for_user(user_id)

    async def get_all_bookings(self) -> list[BookingData]:
        result = await self._session.execute(select(Booking))
        return [self._booking_to_data(b) for b in result.scalars().all()]

    async def update_payment_status(self, booking_id: int, status: str) -> None:
        result = await self._session.execute(
            select(Booking).where(Booking.id == booking_id)
        )
        booking = result.scalar_one_or_none()
        if booking:
            booking.status = status
            await self._session.flush()

    # ── Converters ─────────────────────────────────────────────────────────────

    @staticmethod
    def _room_to_data(room: Room) -> RoomData:
        return RoomData(
            id=room.id,
            room_number=room.room_number,
            type=room.room_type,
            capacity=1,
            price_per_night=float(room.price_per_night),
            amenities=[],
            building="",
            available=room.status == "available",
            image_url="",
        )

    @staticmethod
    def _booking_to_data(booking: Booking) -> BookingData:
        return BookingData(
            id=booking.id,
            room_id=booking.room_id,
            user_id=booking.user_id,
            start_date=booking.check_in,
            end_date=booking.check_out,
            status=booking.status,
            total_cost=float(booking.total_price),
            created_at=booking.created_at if booking.created_at else datetime.now(),
            special_requests=booking.special_requests,
            phone_number=booking.phone_number,
            university_id=booking.university_id,
            national_id=booking.national_id,
        )
