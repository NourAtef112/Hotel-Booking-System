"""Front desk: check-in, check-out, no-show and today's lists (roadmap item 7)."""

from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest
from alembic import command
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.api.admin_front_desk import local_today
from app.models.models import AuditLog, Booking
from tests.db.conftest import alembic_config, recreate_and_migrate
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user

BEFORE_FRONT_DESK = "a8b9c0d1e2f3"


@pytest.fixture
async def today(db_session):
    return await local_today(db_session)


@pytest.fixture
async def desk(db_session):
    return await make_user(db_session, role="front_desk")


@pytest.fixture
async def guest(db_session):
    return await make_user(db_session)


@pytest.fixture
async def room(db_session):
    return await make_room(db_session)


def _code(resp):
    return resp.json()["detail"]["error_code"]


async def _reload(session, booking_id) -> Booking:
    stmt = select(Booking).where(Booking.id == booking_id).execution_options(populate_existing=True)
    return (await session.execute(stmt)).scalar_one()


# ── Check-in ──────────────────────────────────────────────────────────────────

async def test_check_in_on_arrival_day_is_audited(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == "checked_in"

    (entry,) = (await db_session.execute(
        select(AuditLog).where(AuditLog.entity == "booking", AuditLog.entity_id == b.id)
    )).scalars().all()
    assert (entry.action, entry.user_id) == ("booking.check_in", desk.id)
    assert entry.before == {"status": "confirmed"} and entry.after == {"status": "checked_in"}


async def test_late_arrival_can_still_check_in(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=1), nights=3)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 200 and resp.json()["status"] == "checked_in"


@pytest.mark.parametrize("status,offset,nights,code", [
    ("pending", 0, 2, "NOT_CONFIRMED"),
    ("confirmed", 1, 2, "TOO_EARLY"),
    ("confirmed", -3, 2, "STAY_OVER"),
    ("cancelled", 0, 2, "ILLEGAL_STATE_TRANSITION"),
    ("checked_out", -2, 2, "ILLEGAL_STATE_TRANSITION"),
])
async def test_check_in_rules(db_client, db_session, desk, guest, room, today, status, offset, nights, code):
    b = await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=offset),
                           nights=nights, status=status)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 422, resp.text
    assert _code(resp) == code
    assert (await _reload(db_session, b.id)).status == status


async def test_cannot_check_in_while_previous_guest_is_still_in(db_client, db_session, desk, guest, room, today):
    staying = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=2),
                                 check_out=today, status="checked_in")
    arriving = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    resp = await db_client.post(f"/api/admin/bookings/{arriving.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 409 and _code(resp) == "ROOM_OCCUPIED"
    assert f"#{staying.id}" in resp.json()["detail"]["message"]

    # Once the previous guest leaves, the room is dirty: the desk has to confirm.
    out = await db_client.post(f"/api/admin/bookings/{staying.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert out.status_code == 200
    resp = await db_client.post(f"/api/admin/bookings/{arriving.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 409 and _code(resp) == "ROOM_NOT_READY"
    assert resp.json()["detail"]["message"] == f"Room {room.room_number} is dirty. Check in anyway?"
    resp = await db_client.post(f"/api/admin/bookings/{arriving.id}/check-in", headers=auth_headers_for(desk),
                                json={"allow_not_ready": True})
    assert resp.status_code == 200


# ── Check-out ─────────────────────────────────────────────────────────────────

async def test_check_out_on_time_keeps_the_dates(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=2),
                           check_out=today, status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 200
    assert resp.json()["status"] == "checked_out"
    assert (await _reload(db_session, b.id)).check_out == today


async def test_overdue_check_out_keeps_the_booked_dates(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=3),
                           check_out=today - timedelta(days=1), status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 200
    assert (await _reload(db_session, b.id)).check_out == today - timedelta(days=1)


async def test_early_departure_frees_the_remaining_nights(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=1),
                           check_out=today + timedelta(days=3), status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 200
    assert (await _reload(db_session, b.id)).check_out == today

    entry = (await db_session.execute(
        select(AuditLog).where(AuditLog.entity_id == b.id, AuditLog.action == "booking.check_out")
    )).scalar_one()
    # Four nights at 500 booked, one stayed.
    assert entry.before == {"status": "checked_in", "check_out": (today + timedelta(days=3)).isoformat(), "total_price": 2000}
    assert entry.after == {"status": "checked_out", "check_out": today.isoformat(), "total_price": 500}

    # The freed nights can be sold again.
    again = await make_booking(db_session, user=guest, room=room, check_in=today, nights=3)
    assert again.id is not None


async def test_leaving_on_arrival_day_counts_one_night(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=4, status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 200
    assert (await _reload(db_session, b.id)).check_out == today + timedelta(days=1)


@pytest.mark.parametrize("status", ["confirmed", "pending", "checked_out", "no_show"])
async def test_only_checked_in_guests_can_check_out(db_client, db_session, desk, guest, room, today, status):
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=1), nights=2, status=status)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 422 and _code(resp) == "NOT_CHECKED_IN"


# ── No-show ───────────────────────────────────────────────────────────────────

async def test_no_show_releases_the_room(db_client, db_session, desk, guest, room, today):
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/no-show", headers=auth_headers_for(desk))
    assert resp.status_code == 200 and resp.json()["status"] == "no_show"
    entry = (await db_session.execute(
        select(AuditLog).where(AuditLog.entity_id == b.id, AuditLog.action == "booking.no_show")
    )).scalar_one()
    assert entry.after == {"status": "no_show"}
    again = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    assert again.id is not None


@pytest.mark.parametrize("status,offset,code", [
    ("confirmed", 1, "TOO_EARLY"),
    ("pending", 0, "ILLEGAL_STATE_TRANSITION"),
    ("checked_in", 0, "ILLEGAL_STATE_TRANSITION"),
])
async def test_no_show_rules(db_client, db_session, desk, guest, room, today, status, offset, code):
    b = await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=offset), nights=2, status=status)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/no-show", headers=auth_headers_for(desk))
    assert resp.status_code == 422 and _code(resp) == code


# ── Generic status routes can't skip the front desk ───────────────────────────

@pytest.mark.parametrize("target", ["checked_in", "checked_out", "no_show"])
async def test_generic_status_routes_refuse_front_desk_statuses(db_client, db_session, desk, guest, room, today, target):
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    h = auth_headers_for(desk)
    resp = await db_client.patch(f"/api/admin/bookings/{b.id}/status", headers=h, json={"status": target})
    assert resp.status_code == 422 and _code(resp) == "USE_FRONT_DESK_ACTION"
    resp = await db_client.patch(f"/api/v1/admin/bookings/{b.id}", headers=h, json={"status": target})
    assert resp.status_code == 422 and _code(resp) == "USE_FRONT_DESK_ACTION"


# ── Permissions ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("role,can_act", [
    ("admin", True), ("manager", True), ("front_desk", True),
    ("housekeeping", False), ("maintenance", False), ("viewer", False), ("guest", False),
])
async def test_who_can_use_the_front_desk(db_client, db_session, guest, room, today, role, can_act):
    user = await make_user(db_session, role=role)
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    h = auth_headers_for(user)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=h)
    assert resp.status_code == (200 if can_act else 403), resp.text
    listing = await db_client.get("/api/admin/front-desk/today", headers=h)
    assert listing.status_code == (403 if role == "guest" else 200)


# ── Today's lists ─────────────────────────────────────────────────────────────

async def test_today_lists(db_client, db_session, desk, guest, today):
    rooms = [await make_room(db_session) for _ in range(7)]
    d = lambda n: today + timedelta(days=n)  # noqa: E731
    arriving = await make_booking(db_session, user=guest, room=rooms[0], check_in=today, nights=2)
    pending_arrival = await make_booking(db_session, user=guest, room=rooms[1], check_in=today, nights=1, status="pending")
    arrived = await make_booking(db_session, user=guest, room=rooms[2], check_in=today, nights=3, status="checked_in")
    leaving = await make_booking(db_session, user=guest, room=rooms[3], check_in=d(-2), check_out=today, status="checked_in")
    overdue = await make_booking(db_session, user=guest, room=rooms[4], check_in=d(-3), check_out=d(-1), status="checked_in")
    left = await make_booking(db_session, user=guest, room=rooms[5], check_in=d(-2), check_out=today, status="checked_out")
    missed = await make_booking(db_session, user=guest, room=rooms[6], check_in=d(-1), nights=3)
    # Noise that must not show up anywhere.
    await make_booking(db_session, user=guest, room=rooms[0], check_in=d(5), nights=2)
    await make_booking(db_session, user=guest, room=rooms[1], check_in=d(-5), check_out=d(-3), status="checked_out")
    await make_booking(db_session, user=guest, room=rooms[2], check_in=d(-6), check_out=d(-4), status="no_show")

    resp = await db_client.get("/api/admin/front-desk/today", headers=auth_headers_for(desk))
    assert resp.status_code == 200, resp.text
    body = resp.json()
    ids = lambda key: {b["id"] for b in body[key]}  # noqa: E731
    assert body["date"] == today.isoformat()
    assert ids("arrivals") == {arriving.id, pending_arrival.id, arrived.id}
    assert ids("departures") == {leaving.id, overdue.id, left.id}
    assert ids("in_house") == {arrived.id, leaving.id, overdue.id}
    assert ids("not_arrived") == {missed.id}
    assert body["arrivals"][0]["guest_name"]  # full booking rows, ready to display


# ── Database rules ────────────────────────────────────────────────────────────

async def test_checked_in_guest_blocks_overlapping_bookings(db_session, guest, room, today):
    await make_booking(db_session, user=guest, room=room, check_in=today, nights=3, status="checked_in")
    savepoint = await db_session.begin_nested()
    with pytest.raises(IntegrityError):
        await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=1), nights=1)
    await savepoint.rollback()


@pytest.mark.parametrize("inactive", ["checked_out", "no_show"])
async def test_finished_front_desk_bookings_do_not_block(db_session, guest, room, today, inactive):
    await make_booking(db_session, user=guest, room=room, check_in=today, nights=3, status=inactive)
    again = await make_booking(db_session, user=guest, room=room, check_in=today, nights=3)
    assert again.id is not None


async def test_guest_sees_front_desk_statuses_in_my_bookings(db_client, db_session, guest, room, today):
    for i, status in enumerate(["checked_in", "checked_out", "no_show", "completed"]):
        r = room if i == 0 else await make_room(db_session)
        await make_booking(db_session, user=guest, room=r, check_in=today - timedelta(days=1), nights=2, status=status)
    resp = await db_client.get("/api/v1/bookings/me", headers=auth_headers_for(guest))
    assert resp.status_code == 200, resp.text
    assert {b["status"] for b in resp.json()} == {"checked_in", "checked_out", "no_show", "completed"}


# ── Migration ─────────────────────────────────────────────────────────────────

def _run(url: str, sql: list[str], query: str | None = None):
    async def go():
        engine = create_async_engine(url, poolclass=NullPool)
        async with engine.begin() as conn:
            for s in sql:
                await conn.execute(text(s))
            rows = (await conn.execute(text(query))).all() if query else None
        await engine.dispose()
        return rows
    return asyncio.run(go())


def test_downgrade_maps_front_desk_statuses_back(migrated_db: str):
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_front_desk").render_as_string(hide_password=False)
    recreate_and_migrate(scratch, "head")
    _run(scratch, [
        "INSERT INTO users (id, email, full_name, role, is_active) VALUES (1, 'g@x.org', 'G', 'guest', true)",
        "INSERT INTO rooms (id, room_number, room_type, price_per_night, status, is_active) "
        "VALUES (1, 'M1', 'single', 400, 'available', true)",
        "INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, total_price) VALUES "
        "(1, 1, 1, '2030-01-01', '2030-01-03', 'checked_in', 800),"
        "(2, 1, 1, '2030-01-01', '2030-01-03', 'checked_out', 800),"
        "(3, 1, 1, '2030-01-01', '2030-01-03', 'no_show', 800)",
    ])
    command.downgrade(alembic_config(scratch), BEFORE_FRONT_DESK)
    rows = dict(_run(scratch, [], "SELECT id, status::text FROM bookings ORDER BY id"))
    assert rows == {1: "confirmed", 2: "completed", 3: "cancelled"}
    # The labels stay in the type (Postgres can't drop them), so upgrading again is safe.

    command.upgrade(alembic_config(scratch), "head")
    with pytest.raises(Exception, match="bookings_no_overlap"):
        _run(scratch, [
            "UPDATE bookings SET status = 'checked_in' WHERE id = 1",
            "INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, total_price) "
            "VALUES (4, 1, 1, '2030-01-02', '2030-01-04', 'confirmed', 800)",
        ])
