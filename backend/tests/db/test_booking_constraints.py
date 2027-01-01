"""Database-level booking integrity (migration d5e6f7a8b9c0)."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from tests.db.factories import days_from_today, make_booking, make_room, make_user


@pytest.fixture
async def guest(db_session: AsyncSession):
    return await make_user(db_session)


@pytest.fixture
async def room(db_session: AsyncSession):
    return await make_room(db_session)


async def _expect_integrity_error(session: AsyncSession, coro):
    savepoint = await session.begin_nested()
    with pytest.raises(IntegrityError):
        await coro
    await savepoint.rollback()


@pytest.mark.parametrize("first,second", [
    ("confirmed", "confirmed"),
    ("pending", "confirmed"),
    ("pending", "pending"),
])
async def test_overlapping_active_bookings_are_rejected(db_session, guest, room, first, second):
    start = days_from_today(10)
    await make_booking(db_session, user=guest, room=room, check_in=start, nights=3, status=first)
    await _expect_integrity_error(
        db_session,
        make_booking(db_session, user=guest, room=room, check_in=start + timedelta(days=1), status=second),
    )


async def test_back_to_back_stays_are_allowed(db_session, guest, room):
    start = days_from_today(10)
    first = await make_booking(db_session, user=guest, room=room, check_in=start, nights=2)
    second = await make_booking(db_session, user=guest, room=room, check_in=first.check_out, nights=2)
    assert second.id is not None


@pytest.mark.parametrize("inactive", ["cancelled", "rejected", "completed"])
async def test_inactive_bookings_do_not_block_the_room(db_session, guest, room, inactive):
    start = days_from_today(10)
    await make_booking(db_session, user=guest, room=room, check_in=start, nights=3, status=inactive)
    again = await make_booking(db_session, user=guest, room=room, check_in=start, nights=3)
    assert again.id is not None


async def test_same_dates_in_different_rooms_are_allowed(db_session, guest, room):
    other = await make_room(db_session)
    start = days_from_today(10)
    await make_booking(db_session, user=guest, room=room, check_in=start)
    assert (await make_booking(db_session, user=guest, room=other, check_in=start)).id is not None


async def test_check_out_must_be_after_check_in(db_session, guest, room):
    day = days_from_today(10)
    await _expect_integrity_error(
        db_session,
        make_booking(db_session, user=guest, room=room, check_in=day, check_out=day),
    )


async def test_reactivating_into_a_taken_slot_is_rejected(db_session, guest, room):
    start = days_from_today(10)
    cancelled = await make_booking(db_session, user=guest, room=room, check_in=start, status="cancelled")
    await make_booking(db_session, user=guest, room=room, check_in=start)

    savepoint = await db_session.begin_nested()
    cancelled.status = "confirmed"
    with pytest.raises(IntegrityError):
        await db_session.flush()
    await savepoint.rollback()
