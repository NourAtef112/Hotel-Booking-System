"""Live updates and the notification feed (roadmap item 11)."""

from __future__ import annotations

import asyncio
import json
from datetime import timedelta

import pytest
from sqlalchemy import delete, text
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.api import admin_live
from app.core.clock import local_today
from app.models.models import AuditLog
from app.models.user import User
from app.services import live_events
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def engine(migrated_db):
    eng = create_async_engine(migrated_db, poolclass=NullPool)
    yield eng
    await eng.dispose()


async def _commit_audit(engine, action="booking.status", entity="booking", entity_id=1, rollback=False) -> int:
    """Insert an audit row in its own transaction (the trigger only fires on a real commit)."""
    async with engine.connect() as conn:
        tx = await conn.begin()
        new_id = (await conn.execute(text(
            "INSERT INTO audit_log (action, entity, entity_id) VALUES (:a, :e, :i) RETURNING id"
        ), {"a": action, "e": entity, "i": entity_id})).scalar_one()
        await (tx.rollback() if rollback else tx.commit())
        return new_id


async def _cleanup(engine, ids):
    async with engine.begin() as conn:
        await conn.execute(delete(AuditLog).where(AuditLog.id.in_(ids)))


async def _drain(q: asyncio.Queue, wait=1.0) -> list[dict]:
    out = []
    try:
        while True:
            out.append(await asyncio.wait_for(q.get(), timeout=wait))
            wait = 0.2
    except asyncio.TimeoutError:
        return out


# ── Trigger + hub ─────────────────────────────────────────────────────────────

async def test_hub_hears_committed_actions_only(engine):
    hub = live_events.Hub(lambda: engine)
    a, b = hub.subscribe(), hub.subscribe()
    await asyncio.wait_for(hub.connected.wait(), timeout=5)
    ids = []
    try:
        await _commit_audit(engine, rollback=True)                       # rolled back: silent
        ids.append(await _commit_audit(engine, action="auth.login", entity="user"))  # sign-ins: silent
        ids.append(await _commit_audit(engine, action="booking.check_in", entity_id=42))
        got_a, got_b = await _drain(a), await _drain(b)
        assert got_a == got_b
        assert [(e["type"], e["action"], e["entity"], e["entity_id"]) for e in got_a] == [
            ("change", "booking.check_in", "booking", 42)]
        assert got_a[0]["id"] == ids[-1]
        assert "before" not in got_a[0] and "after" not in got_a[0]      # ids only, never data

        hub.unsubscribe(b)
        assert hub.subscriber_count == 1
    finally:
        await hub.stop()
        await _cleanup(engine, ids)


async def test_stalled_subscriber_gets_resync(engine):
    hub = live_events.Hub(lambda: engine)
    q = hub.subscribe()
    try:
        for i in range(live_events.QUEUE_SIZE + 5):
            hub.publish({"type": "change", "id": i})
        got = await _drain(q, wait=0.2)
        # The backlog is dropped for one resync; what arrives after it is kept.
        assert got[0] == {"type": "resync"}
        assert [e["id"] for e in got[1:]] == list(range(live_events.QUEUE_SIZE + 1, live_events.QUEUE_SIZE + 5))
    finally:
        await hub.stop()


# ── /events stream ────────────────────────────────────────────────────────────

async def test_events_stream_delivers_changes(db_client, db_session, engine, monkeypatch):
    desk = await make_user(db_session, role="front_desk")
    headers = auth_headers_for(desk)
    hub = live_events.Hub(lambda: engine)
    monkeypatch.setattr(live_events, "hub", hub)
    monkeypatch.setattr(admin_live, "MAX_STREAM_SECONDS", 2.5)
    monkeypatch.setattr(admin_live, "HEARTBEAT_SECONDS", 0.5)
    ids = []

    async def produce():
        await asyncio.wait_for(hub.connected.wait(), timeout=5)
        await asyncio.sleep(0.2)
        ids.append(await _commit_audit(engine, action="room.hk_status", entity="room", entity_id=7))

    try:
        producer = asyncio.create_task(produce())
        resp = await db_client.get("/api/admin/events", headers=headers, timeout=10)   # ends at the deadline
        await producer
        assert resp.status_code == 200
        assert resp.headers["content-type"].startswith("text/event-stream")
        body = resp.text
        assert body.startswith("event: hello")
        assert ": ping" in body
        change = next(block for block in body.split("\n\n") if "event: change" in block)
        assert f"id: {ids[0]}" in change
        data = json.loads(change.split("data: ", 1)[1])
        assert data == {"id": ids[0], "action": "room.hk_status", "entity": "room", "entity_id": 7, "user_id": None}
        assert hub.subscriber_count == 0      # unsubscribed when the stream ended
    finally:
        await hub.stop()
        await _cleanup(engine, ids)


async def test_events_need_a_staff_token(db_client, db_session):
    guest = await make_user(db_session)
    assert (await db_client.get("/api/admin/events")).status_code == 401
    assert (await db_client.get("/api/admin/events", headers=auth_headers_for(guest))).status_code == 403


# ── Notification feed ─────────────────────────────────────────────────────────

async def _feed(client, headers):
    resp = await client.get("/api/admin/notifications", headers=headers)
    assert resp.status_code == 200, resp.text
    return resp.json()


class Member:
    """Id and headers captured up front: API calls expire the shared session's objects."""
    def __init__(self, user):
        self.id = user.id
        self.h = auth_headers_for(user)


@pytest.fixture
async def team(db_session):
    roles = {"manager": "manager", "desk": "front_desk", "maid": "housekeeping", "maid2": "housekeeping",
             "fixer": "maintenance", "student": "guest"}
    return {k: Member(await make_user(db_session, role=r)) for k, r in roles.items()}


async def test_feed_tells_the_right_people(db_client, db_session, team):
    today = await local_today(db_session)
    room = await make_room(db_session)
    room_id, room_number = room.id, room.room_number
    
    # A website booking request: front desk and managers hear, housekeeping doesn't.
    resp = await db_client.post("/api/v1/bookings/", headers=team["student"].h, json={
        "room_id": room_id, "start_date": (today + timedelta(days=30)).isoformat(),
        "end_date": (today + timedelta(days=32)).isoformat()})
    assert resp.status_code == 201, resp.text
    booking_id = resp.json()["id"]

    desk_feed = await _feed(db_client, team["desk"].h)
    top = desk_feed["items"][0]
    assert top["title"] == "New booking request" and top["kind"] == "new_booking"
    assert f"#{booking_id}" in top["body"] and f"Room {room_number}" in top["body"]
    assert top["link"] == f"/admin/bookings?open={booking_id}"
    assert desk_feed["unread"] == 1
    assert (await _feed(db_client, team["maid"].h))["items"] == []

    # The manager confirms it: the desk hears, the manager doesn't hear their own action.
    await db_client.patch(f"/api/admin/bookings/{booking_id}/status", headers=team["manager"].h,
                          json={"status": "confirmed"})
    desk_items = (await _feed(db_client, team["desk"].h))["items"]
    assert desk_items[0]["title"] == "Booking confirmed" and "by " in desk_items[0]["body"]
    assert all(i["title"] != "Booking confirmed" for i in (await _feed(db_client, team["manager"].h))["items"])

    # A block: front desk and housekeeping hear, maintenance (who made it) doesn't.
    await db_client.post("/api/admin/room-blocks", headers=team["fixer"].h, json={
        "room_id": room_id, "start_date": (today + timedelta(days=40)).isoformat(),
        "end_date": (today + timedelta(days=42)).isoformat(), "reason": "Painting"})
    assert "Painting" in (await _feed(db_client, team["maid"].h))["items"][0]["body"]
    assert (await _feed(db_client, team["fixer"].h))["items"] == []

    # A task assigned to one housekeeper is told to her only.
    resp = await db_client.post("/api/admin/housekeeping/tasks", headers=team["manager"].h, json={
        "room_id": room_id, "kind": "pickup", "notes": "Extra towels", "assigned_to": team["maid"].id})
    assert resp.status_code == 201, resp.text
    maid_top = (await _feed(db_client, team["maid"].h))["items"][0]
    assert maid_top["title"] == "Task assigned to you" and "Extra towels" in maid_top["body"]
    assert all(i["kind"] != "task" for i in (await _feed(db_client, team["maid2"].h))["items"])


async def test_check_out_tells_housekeeping(db_client, db_session, team):
    today = await local_today(db_session)
    room = await make_room(db_session)
    b = await make_booking(db_session, user=await db_session.get(User, team["student"].id), room=room, check_in=today - timedelta(days=1),
                           check_out=today + timedelta(days=1), status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=team["desk"].h)
    assert resp.status_code == 200, resp.text
    top = (await _feed(db_client, team["maid"].h))["items"][0]
    assert top["title"] == "Guest checked out" and "needs cleaning" in top["body"]


async def test_read_clear_and_dismiss(db_client, db_session, team):
    manager, desk = team["manager"].h, team["desk"].h
    rooms = []
    for n in range(3):
        resp = await db_client.post("/api/admin/rooms", headers=manager, json={
            "room_number": f"N{n}{team['manager'].id}", "type": "single", "price_per_night": 300})
        assert resp.status_code == 201, resp.text
        rooms.append(resp.json()["id"])
    feed = await _feed(db_client, desk)
    assert [i["title"] for i in feed["items"]] == ["Room added"] * 3
    assert feed["unread"] == 3
    newest, middle, oldest = (i["id"] for i in feed["items"])
    h = desk

    assert (await db_client.post("/api/admin/notifications/read", headers=h, json={"up_to_id": middle})).status_code == 204
    feed = await _feed(db_client, desk)
    assert feed["unread"] == 1 and [i["read"] for i in feed["items"]] == [False, True, True]
    # Markers never go backwards (another tab with an older list).
    await db_client.post("/api/admin/notifications/read", headers=h, json={"up_to_id": oldest})
    assert (await _feed(db_client, desk))["unread"] == 1

    assert (await db_client.post(f"/api/admin/notifications/{newest}/dismiss", headers=h)).status_code == 204
    assert [i["id"] for i in (await _feed(db_client, desk))["items"]] == [middle, oldest]
    assert (await db_client.post("/api/admin/notifications/999999999/dismiss", headers=h)).status_code == 404

    assert (await db_client.post("/api/admin/notifications/clear", headers=h, json={"up_to_id": middle})).status_code == 204
    assert (await _feed(db_client, desk))["items"] == []
    # Another user's state is untouched.
    other = auth_headers_for(await make_user(db_session, role="front_desk"))
    assert len((await _feed(db_client, other))["items"]) == 3


async def test_feed_needs_staff(db_client, team):
    resp = await db_client.get("/api/admin/notifications", headers=team["student"].h)
    assert resp.status_code == 403


async def test_get_one_booking(db_client, db_session, team):
    room = await make_room(db_session)
    b = await make_booking(db_session, user=await db_session.get(User, team["student"].id), room=room)
    booking_id = b.id
    resp = await db_client.get(f"/api/admin/bookings/{booking_id}", headers=team["maid"].h)
    assert resp.status_code == 200 and resp.json()["id"] == booking_id
    assert (await db_client.get("/api/admin/bookings/999999", headers=team["maid"].h)).status_code == 404
    assert (await db_client.get(f"/api/admin/bookings/{booking_id}", headers=team["student"].h)).status_code == 403


async def test_hub_resyncs_after_losing_its_connection(engine):
    hub = live_events.Hub(lambda: engine)
    q = hub.subscribe()
    await asyncio.wait_for(hub.connected.wait(), timeout=5)
    try:
        async with engine.connect() as conn:   # what a DB restart or failover looks like
            await conn.execute(text(
                "SELECT pg_terminate_backend(pid) FROM pg_stat_activity "
                "WHERE query ILIKE 'LISTEN%' AND pid <> pg_backend_pid() AND datname = current_database()"))
        got = await _drain(q, wait=5)
        assert {"type": "resync"} in got
        assert hub.connected.is_set()
    finally:
        await hub.stop()
