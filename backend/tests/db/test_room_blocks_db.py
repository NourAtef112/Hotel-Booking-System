"""Room blocks (roadmap item 10): dated out-of-order / out-of-service periods."""

from __future__ import annotations

from datetime import date, timedelta

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.core.clock import local_today
from app.models.models import AuditLog, RoomBlock
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def today(db_session):
    return await local_today(db_session)


@pytest.fixture
async def fixer(db_session):
    return await make_user(db_session, role="maintenance")


@pytest.fixture
async def desk(db_session):
    return await make_user(db_session, role="front_desk")


@pytest.fixture
async def guest(db_session):
    return await make_user(db_session)


def _code(resp):
    return resp.json()["detail"]["error_code"]


def _iso(d: date) -> str:
    return d.isoformat()


async def _block(client, user, room_id, start, end, reason="Painting", kind="out_of_order"):
    return await client.post("/api/admin/room-blocks", headers=auth_headers_for(user), json={
        "room_id": room_id, "start_date": _iso(start), "end_date": _iso(end), "kind": kind, "reason": reason,
    })


async def _audit(session, block_id):
    stmt = (select(AuditLog).where(AuditLog.entity == "room_block", AuditLog.entity_id == block_id)
            .order_by(AuditLog.id).execution_options(populate_existing=True))
    return list((await session.execute(stmt)).scalars().all())


# ── CRUD ──────────────────────────────────────────────────────────────────────

async def test_create_list_update_delete_is_audited(db_client, db_session, fixer, today):
    room = await make_room(db_session)
    room_id, room_number = room.id, room.room_number
    d = lambda n: today + timedelta(days=n)  # noqa: E731

    resp = await _block(db_client, fixer, room_id, d(3), d(6), reason="  Painting  ")
    assert resp.status_code == 201, resp.text
    body = resp.json()
    block_id = body["id"]
    assert body["room_number"] == room_number
    assert body["reason"] == "Painting"
    assert body["kind"] == "out_of_order"
    assert body["created_by_name"]

    listed = await db_client.get("/api/admin/room-blocks", headers=auth_headers_for(fixer),
                                 params={"date_from": _iso(d(0)), "date_to": _iso(d(14))})
    assert block_id in {b["id"] for b in listed.json()}
    outside = await db_client.get("/api/admin/room-blocks", headers=auth_headers_for(fixer),
                                  params={"date_from": _iso(d(6)), "date_to": _iso(d(14))})
    assert block_id not in {b["id"] for b in outside.json()}  # end date is exclusive

    resp = await db_client.patch(f"/api/admin/room-blocks/{block_id}", headers=auth_headers_for(fixer),
                                 json={"end_date": _iso(d(8)), "kind": "out_of_service"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["end_date"] == _iso(d(8)) and resp.json()["kind"] == "out_of_service"

    resp = await db_client.delete(f"/api/admin/room-blocks/{block_id}", headers=auth_headers_for(fixer))
    assert resp.status_code == 204
    gone = await db_session.execute(select(RoomBlock).where(RoomBlock.id == block_id))
    assert gone.scalar_one_or_none() is None

    entries = await _audit(db_session, block_id)
    assert [e.action for e in entries] == ["room_block.create", "room_block.update", "room_block.delete"]
    assert entries[1].before == {"end_date": _iso(d(6)), "kind": "out_of_order"}
    assert entries[1].after == {"end_date": _iso(d(8)), "kind": "out_of_service"}


async def test_running_block_can_be_ended_today(db_client, db_session, fixer, today):
    room = await make_room(db_session)
    block = RoomBlock(room_id=room.id, start_date=today - timedelta(days=2), end_date=today + timedelta(days=5),
                      reason="Leak")
    db_session.add(block)
    await db_session.flush()
    block_id = block.id

    resp = await db_client.patch(f"/api/admin/room-blocks/{block_id}", headers=auth_headers_for(fixer),
                                 json={"end_date": _iso(today)})
    assert resp.status_code == 200, resp.text
    resp = await db_client.patch(f"/api/admin/room-blocks/{block_id}", headers=auth_headers_for(fixer),
                                 json={"end_date": _iso(today - timedelta(days=1))})
    assert resp.status_code == 422 and _code(resp) == "INVALID_DATE"


# ── Validation ────────────────────────────────────────────────────────────────

@pytest.mark.parametrize("start,end,reason,code", [
    (3, 6, "   ", "REASON_REQUIRED"),
    (6, 6, "Paint", "INVALID_DATE_RANGE"),
    (6, 3, "Paint", "INVALID_DATE_RANGE"),
    (-5, 0, "Paint", "INVALID_DATE"),
])
async def test_create_rules(db_client, db_session, fixer, today, start, end, reason, code):
    room = await make_room(db_session)
    resp = await _block(db_client, fixer, room.id, today + timedelta(days=start), today + timedelta(days=end),
                        reason=reason)
    assert resp.status_code == 422 and _code(resp) == code


async def test_unknown_or_inactive_room(db_client, db_session, fixer, today):
    off = await make_room(db_session, is_active=False)
    for room_id in (off.id, 999999):
        resp = await _block(db_client, fixer, room_id, today + timedelta(days=1), today + timedelta(days=2))
        assert resp.status_code == 404 and _code(resp) == "ROOM_NOT_FOUND"


async def test_refused_over_active_bookings(db_client, db_session, fixer, guest, today):
    room = await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=4), nights=2)
    await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=10), nights=2,
                       status="cancelled")
    room_id, bk_id = room.id, bk.id

    resp = await _block(db_client, fixer, room_id, today + timedelta(days=3), today + timedelta(days=12))
    assert resp.status_code == 409 and _code(resp) == "ROOM_HAS_BOOKINGS"
    assert f"#{bk_id}" in resp.json()["detail"]["message"]

    # Touching dates are fine: the booking checks out the day the block starts.
    resp = await _block(db_client, fixer, room_id, today + timedelta(days=6), today + timedelta(days=12))
    assert resp.status_code == 201, resp.text


async def test_refused_over_another_block(db_client, db_session, fixer, today):
    room = await make_room(db_session)
    room_id = room.id
    d = lambda n: today + timedelta(days=n)  # noqa: E731
    assert (await _block(db_client, fixer, room_id, d(2), d(5))).status_code == 201
    second = await _block(db_client, fixer, room_id, d(7), d(9))
    assert second.status_code == 201

    resp = await _block(db_client, fixer, room_id, d(4), d(6))
    assert resp.status_code == 409 and _code(resp) == "BLOCK_OVERLAP"
    resp = await db_client.patch(f"/api/admin/room-blocks/{second.json()['id']}", headers=auth_headers_for(fixer),
                                 json={"start_date": _iso(d(4))})
    assert resp.status_code == 409 and _code(resp) == "BLOCK_OVERLAP"
    assert (await _block(db_client, fixer, room_id, d(5), d(7))).status_code == 201  # fills the gap exactly


async def test_db_constraints_back_up_the_rules(db_session, today):
    room = await make_room(db_session)
    db_session.add(RoomBlock(room_id=room.id, start_date=today, end_date=today + timedelta(days=3), reason="a"))
    await db_session.flush()
    for start, end in ((today + timedelta(days=1), today + timedelta(days=2)),   # overlap
                       (today + timedelta(days=9), today + timedelta(days=9))):  # empty range
        savepoint = await db_session.begin_nested()
        with pytest.raises(IntegrityError):
            db_session.add(RoomBlock(room_id=room.id, start_date=start, end_date=end, reason="b"))
            await db_session.flush()
        await savepoint.rollback()


# ── Bookings respect blocks ───────────────────────────────────────────────────

async def test_admin_booking_refused_on_blocked_dates(db_client, db_session, fixer, desk, today):
    room = await make_room(db_session)
    room_id, room_number = room.id, room.room_number
    d = lambda n: today + timedelta(days=n)  # noqa: E731
    assert (await _block(db_client, fixer, room_id, d(5), d(8), reason="Boiler")).status_code == 201

    body = {"guest_name": "Visitor", "guest_email": "v@example.org", "guest_phone": "+201000000001",
            "room_id": room_id, "start_date": _iso(d(7)), "end_date": _iso(d(9))}
    resp = await db_client.post("/api/admin/bookings/manual", json=body, headers=auth_headers_for(desk))
    assert resp.status_code == 409 and _code(resp) == "ROOM_BLOCKED"
    assert room_number in resp.json()["detail"]["message"] and "Boiler" in resp.json()["detail"]["message"]

    body.update(start_date=_iso(d(8)), end_date=_iso(d(10)))   # starts the day the room is back
    resp = await db_client.post("/api/admin/bookings/manual", json=body, headers=auth_headers_for(desk))
    assert resp.status_code == 201, resp.text
    booking_id = resp.json()["id"]

    # Moving or stretching it into the block is refused too.
    resp = await db_client.patch(f"/api/admin/bookings/{booking_id}", headers=auth_headers_for(desk),
                                 json={"start_date": _iso(d(6))})
    assert resp.status_code == 409 and _code(resp) == "ROOM_BLOCKED"


async def test_move_into_blocked_room_refused(db_client, db_session, fixer, desk, guest, today):
    a, b = await make_room(db_session), await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=a, check_in=today + timedelta(days=3), nights=2)
    a_id, b_id, bk_id = a.id, b.id, bk.id
    assert (await _block(db_client, fixer, b_id, today + timedelta(days=2), today + timedelta(days=4))).status_code == 201

    resp = await db_client.patch(f"/api/admin/bookings/{bk_id}", headers=auth_headers_for(desk), json={"room_id": b_id})
    assert resp.status_code == 409 and _code(resp) == "ROOM_BLOCKED"
    # Unrelated edits to a booking are not affected.
    resp = await db_client.patch(f"/api/admin/bookings/{bk_id}", headers=auth_headers_for(desk),
                                 json={"guest_name": "Renamed"})
    assert resp.status_code == 200, resp.text
    assert resp.json()["room_id"] == a_id


async def test_guest_booking_refused_with_generic_message(db_client, db_session, fixer, guest, today):
    room = await make_room(db_session)
    room_id = room.id
    assert (await _block(db_client, fixer, room_id, today + timedelta(days=30), today + timedelta(days=33),
                         reason="Internal: contractor")).status_code == 201

    resp = await db_client.post("/api/v1/bookings/", headers=auth_headers_for(guest), json={
        "room_id": room_id, "start_date": _iso(today + timedelta(days=32)), "end_date": _iso(today + timedelta(days=34)),
    })
    assert resp.status_code == 409 and _code(resp) == "ROOM_UNAVAILABLE"
    assert "contractor" not in resp.text


async def test_check_in_refused_while_blocked(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    # Legacy data: a booking that predates the block (the API would refuse to create this pair).
    bk = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    db_session.add(RoomBlock(room_id=room.id, start_date=today, end_date=today + timedelta(days=1), reason="Flood"))
    await db_session.flush()

    resp = await db_client.post(f"/api/admin/bookings/{bk.id}/check-in", headers=auth_headers_for(desk),
                                json={"allow_not_ready": True})
    assert resp.status_code == 409 and _code(resp) == "ROOM_OUT_OF_ORDER"
    assert "Flood" in resp.json()["detail"]["message"]


async def test_board_shows_todays_block(db_client, db_session, fixer, today):
    room = await make_room(db_session)
    later = await make_room(db_session)
    room_id, later_id = room.id, later.id
    assert (await _block(db_client, fixer, room_id, today, today + timedelta(days=3), reason="Plumbing")).status_code == 201
    assert (await _block(db_client, fixer, later_id, today + timedelta(days=1), today + timedelta(days=3))).status_code == 201

    resp = await db_client.get("/api/admin/housekeeping/board", headers=auth_headers_for(fixer))
    rooms = {r["id"]: r for r in resp.json()["rooms"]}
    assert rooms[room_id]["block_today"]["reason"] == "Plumbing"
    assert rooms[room_id]["block_today"]["end_date"] == _iso(today + timedelta(days=3))
    assert rooms[later_id]["block_today"] is None


async def test_guest_room_list_hides_unavailable_rooms(db_client, db_session, fixer, guest, today):
    free = await make_room(db_session)
    blocked = await make_room(db_session)
    booked = await make_room(db_session)
    free_id, blocked_id, booked_id = free.id, blocked.id, booked.id
    await make_booking(db_session, user=guest, room=booked, check_in=today + timedelta(days=21), nights=2)
    assert (await _block(db_client, fixer, blocked_id, today + timedelta(days=22), today + timedelta(days=25))).status_code == 201

    async def ids(start, end):
        resp = await db_client.get("/api/v1/rooms/", params={
            "check_in": _iso(today + timedelta(days=start)), "check_out": _iso(today + timedelta(days=end)),
            "page_size": 100})
        assert resp.status_code == 200, resp.text
        return {r["id"] for r in resp.json()["rooms"]}

    stay = await ids(20, 23)
    assert free_id in stay and blocked_id not in stay and booked_id not in stay
    before = await ids(10, 12)
    assert {free_id, blocked_id, booked_id} <= before

    resp = await db_client.get("/api/v1/rooms/", params={"check_in": _iso(today)})
    assert resp.status_code == 422 and _code(resp) == "INVALID_DATE_RANGE"


# ── Permissions ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("role,can_view,can_change", [
    ("admin", True, True),
    ("manager", True, True),
    ("maintenance", True, True),
    ("front_desk", True, False),
    ("housekeeping", True, False),
    ("viewer", True, False),
    ("guest", False, False),
])
async def test_permissions(db_client, db_session, today, role, can_view, can_change):
    user = await make_user(db_session, role=role)
    room = await make_room(db_session)
    room_id = room.id
    headers = auth_headers_for(user)

    resp = await db_client.get("/api/admin/room-blocks", headers=headers)
    assert resp.status_code == (200 if can_view else 403)
    resp = await _block(db_client, user, room_id, today + timedelta(days=1), today + timedelta(days=2))
    assert resp.status_code == (201 if can_change else 403)
