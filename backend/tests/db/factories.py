"""
Factories for the real-DB tests. Each one inserts a row, flushes so the
database assigns the id, and returns the ORM object. Defaults are unique per
call so tests don't collide on unique columns.
"""

from __future__ import annotations

import itertools
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from app.core import security
from app.models.models import Booking, Room, User

_seq = itertools.count(1)


def days_from_today(n: int) -> date:
    return date.today() + timedelta(days=n)


async def make_user(
    session: AsyncSession,
    *,
    role: str = "guest",
    email: str | None = None,
    full_name: str | None = None,
    password: str = "Passw0rd!",
    is_active: bool = True,
) -> User:
    n = next(_seq)
    user = User(
        email=email or f"user{n}@test.ejust.edu.eg",
        full_name=full_name or f"Test User {n}",
        hashed_password=security.hash_password(password),
        role=role,
        is_active=is_active,
    )
    session.add(user)
    await session.flush()
    return user


async def make_room(
    session: AsyncSession,
    *,
    room_number: str | None = None,
    room_type: str = "single",
    price_per_night: Decimal | float = Decimal("500.00"),
    status: str = "available",
    is_active: bool = True,
) -> Room:
    n = next(_seq)
    room = Room(
        room_number=room_number or f"T{n:04d}",
        room_type=room_type,
        price_per_night=Decimal(str(price_per_night)),
        status=status,
        is_active=is_active,
    )
    session.add(room)
    await session.flush()
    return room


async def make_booking(
    session: AsyncSession,
    *,
    user: User,
    room: Room,
    check_in: date | None = None,
    nights: int = 2,
    check_out: date | None = None,
    status: str = "confirmed",
    total_price: Decimal | float | None = None,
    special_requests: str | None = None,
    **extra,
) -> Booking:
    check_in = check_in or days_from_today(7)
    check_out = check_out or check_in + timedelta(days=nights)
    if total_price is None:
        total_price = Decimal(room.price_per_night) * (check_out - check_in).days
    booking = Booking(
        user_id=user.id,
        room_id=room.id,
        check_in=check_in,
        check_out=check_out,
        status=status,
        total_price=Decimal(str(total_price)),
        special_requests=special_requests,
        **extra,
    )
    session.add(booking)
    await session.flush()
    return booking


def auth_headers_for(user: User) -> dict[str, str]:
    token = security.create_access_token(data={"sub": str(user.id)})
    return {"Authorization": f"Bearer {token}"}
