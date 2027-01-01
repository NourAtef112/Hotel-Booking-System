"""Housekeeping: room cleaning status, availability, tasks (roadmap item 8)."""

from __future__ import annotations

import asyncio
from datetime import timedelta

import pytest
from alembic import command
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.clock import local_today
from app.models.models import AuditLog, HousekeepingTask, Room
from app.services import housekeeping_service as hk
from tests.db.conftest import alembic_config, recreate_and_migrate
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user

BEFORE_HK = "b9c0d1e2f3a4"


@pytest.fixture
async def today(db_session):
    return await local_today(db_session)


@pytest.fixture
async def maid(db_session):
    return await make_user(db_session, role="housekeeping")


@pytest.fixture
async def desk(db_session):
    return await make_user(db_session, role="front_desk")


@pytest.fixture
async def guest(db_session):
    return await make_user(db_session)


def _code(resp):
    return resp.json()["detail"]["error_code"]


async def _room(session, room_id) -> Room:
    stmt = select(Room).where(Room.id == room_id).execution_options(populate_existing=True)
    return (await session.execute(stmt)).scalar_one()


async def _tasks(session, room_id) -> list[HousekeepingTask]:
    stmt = (select(HousekeepingTask).where(HousekeepingTask.room_id == room_id).order_by(HousekeepingTask.id)
            .execution_options(populate_existing=True))
    return list((await session.execute(stmt)).scalars().all())


async def _board_room(client, headers, room_id):
    resp = await client.get("/api/admin/housekeeping/board", headers=headers)
    assert resp.status_code == 200, resp.text
    return next(r for r in resp.json()["rooms"] if r["id"] == room_id)


# ── Check-out and check-in ────────────────────────────────────────────────────

async def test_check_out_makes_the_room_dirty_with_a_departure_clean(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=2), check_out=today,
                           status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    assert resp.status_code == 200
    r = await _room(db_session, room.id)
    assert r.hk_status == "dirty" and r.hk_updated_by == desk.id
    (task,) = await _tasks(db_session, room.id)
    assert (task.kind, task.status, task.due_date, task.booking_id) == ("departure", "open", today, b.id)


async def test_check_out_replaces_todays_stayover_clean(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    b = await make_booking(db_session, user=guest, room=room, check_in=today - timedelta(days=1), nights=3,
                           status="checked_in")
    assert await hk.daily_run(db_session, today) == [room.id]
    await db_client.post(f"/api/admin/bookings/{b.id}/check-out", json={"allow_unpaid": True}, headers=auth_headers_for(desk))
    kinds = {(t.kind, t.status) for t in await _tasks(db_session, room.id)}
    assert kinds == {("stayover", "cancelled"), ("departure", "open")}


@pytest.mark.parametrize("hk_status", ["dirty", "pickup"])
async def test_check_in_to_a_room_that_is_not_ready_needs_confirming(db_client, db_session, desk, guest, today, hk_status):
    room = await make_room(db_session)
    room.hk_status = hk_status
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    h = auth_headers_for(desk)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=h)
    assert resp.status_code == 409 and _code(resp) == "ROOM_NOT_READY"
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=h, json={"allow_not_ready": True})
    assert resp.status_code == 200


@pytest.mark.parametrize("hk_status", ["clean", "inspected"])
async def test_ready_rooms_check_in_straight_away(db_client, db_session, desk, guest, today, hk_status):
    room = await make_room(db_session)
    room.hk_status = hk_status
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=auth_headers_for(desk))
    assert resp.status_code == 200


async def test_no_check_in_to_an_out_of_order_room(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    room.availability, room.availability_reason = "out_of_order", "Leaking pipe"
    b = await make_booking(db_session, user=guest, room=room, check_in=today, nights=2)
    resp = await db_client.post(f"/api/admin/bookings/{b.id}/check-in", headers=auth_headers_for(desk),
                                json={"allow_not_ready": True})
    assert resp.status_code == 409 and _code(resp) == "ROOM_OUT_OF_ORDER"
    assert "Leaking pipe" in resp.json()["detail"]["message"]


# ── Daily run ─────────────────────────────────────────────────────────────────

async def test_daily_run_makes_stayover_rooms_dirty_once(db_session, guest, today):
    staying = await make_room(db_session)
    leaving = await make_room(db_session)
    arrived_today = await make_room(db_session)
    await make_booking(db_session, user=guest, room=staying, check_in=today - timedelta(days=1), nights=3, status="checked_in")
    await make_booking(db_session, user=guest, room=leaving, check_in=today - timedelta(days=2), check_out=today, status="checked_in")
    await make_booking(db_session, user=guest, room=arrived_today, check_in=today, nights=2, status="checked_in")

    assert await hk.daily_run(db_session, today) == [staying.id]
    assert (await _room(db_session, staying.id)).hk_status == "dirty"
    assert (await _room(db_session, leaving.id)).hk_status == "clean"   # departure clean comes with check-out
    assert (await _room(db_session, arrived_today.id)).hk_status == "clean"

    # Cleaned after the run: running again changes nothing.
    r = await _room(db_session, staying.id)
    r.hk_status = "clean"
    await db_session.flush()
    assert await hk.daily_run(db_session, today) == []
    assert (await _room(db_session, staying.id)).hk_status == "clean"
    assert len(await _tasks(db_session, staying.id)) == 1


async def test_board_runs_the_daily_step_and_shows_the_day(db_client, db_session, maid, guest, today):
    staying = await make_room(db_session)
    arriving = await make_room(db_session)
    await make_booking(db_session, user=guest, room=staying, check_in=today - timedelta(days=1), nights=3,
                       status="checked_in", )
    await make_booking(db_session, user=guest, room=arriving, check_in=today, nights=2)
    h = auth_headers_for(maid)
    room = await _board_room(db_client, h, staying.id)
    assert room["hk_status"] == "dirty" and room["occupied"] and room["guest_name"]
    assert [t["kind"] for t in room["tasks"]] == ["stayover"]
    assert not room["departure_today"] and not room["arrival_today"]
    assert (await _board_room(db_client, h, arriving.id))["arrival_today"] is True

    entry = (await db_session.execute(
        select(AuditLog).where(AuditLog.action == "housekeeping.daily_run")
    )).scalar_one()
    assert entry.user_id is None and staying.id in entry.after["rooms"]

    board = (await db_client.get("/api/admin/housekeeping/board", headers=h)).json()
    assert board["date"] == today.isoformat()
    assert maid.id in {s["id"] for s in board["staff"]}


# ── Room status by hand ───────────────────────────────────────────────────────

async def test_marking_clean_finishes_cleaning_but_not_inspection(db_client, db_session, maid, today):
    room = await make_room(db_session)
    room.hk_status = "dirty"
    db_session.add_all([
        HousekeepingTask(room_id=room.id, kind="departure", due_date=today, status="open"),
        HousekeepingTask(room_id=room.id, kind="inspection", due_date=today, status="open"),
    ])
    await db_session.flush()
    h = auth_headers_for(maid)
    resp = await db_client.patch(f"/api/admin/rooms/{room.id}/housekeeping", headers=h, json={"hk_status": "clean"})
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert body["hk_status"] == "clean" and body["hk_updated_by_name"] == maid.full_name
    assert {(t["kind"], t["status"]) for t in body["tasks"]} == {("departure", "done"), ("inspection", "open")}

    resp = await db_client.patch(f"/api/admin/rooms/{room.id}/housekeeping", headers=h, json={"hk_status": "inspected"})
    assert {t["status"] for t in resp.json()["tasks"]} == {"done"}

    entries = (await db_session.execute(
        select(AuditLog).where(AuditLog.entity == "room", AuditLog.entity_id == room.id).order_by(AuditLog.id)
    )).scalars().all()
    assert [(e.action, e.before, e.after) for e in entries] == [
        ("room.hk_status", {"hk_status": "dirty"}, {"hk_status": "clean"}),
        ("room.hk_status", {"hk_status": "clean"}, {"hk_status": "inspected"}),
    ]


async def test_asking_for_a_pickup_opens_one_task(db_client, db_session, maid):
    room = await make_room(db_session)
    h = auth_headers_for(maid)
    for _ in range(2):
        resp = await db_client.patch(f"/api/admin/rooms/{room.id}/housekeeping", headers=h, json={"hk_status": "pickup"})
        assert resp.status_code == 200
    assert [t["kind"] for t in resp.json()["tasks"]] == ["pickup"]


async def test_unknown_room_status_is_rejected(db_client, db_session, maid):
    room = await make_room(db_session)
    resp = await db_client.patch(f"/api/admin/rooms/{room.id}/housekeeping", headers=auth_headers_for(maid),
                                 json={"hk_status": "sparkling"})
    assert resp.status_code == 422


# ── Availability ──────────────────────────────────────────────────────────────

async def test_out_of_order_needs_a_reason_and_is_audited(db_client, db_session):
    fixer = await make_user(db_session, role="maintenance")
    room = await make_room(db_session)
    h = auth_headers_for(fixer)
    url = f"/api/admin/rooms/{room.id}/availability"
    resp = await db_client.patch(url, headers=h, json={"availability": "out_of_order", "reason": "  "})
    assert resp.status_code == 422 and _code(resp) == "REASON_REQUIRED"
    resp = await db_client.patch(url, headers=h, json={"availability": "out_of_order", "reason": "AC broken"})
    assert resp.status_code == 200
    assert (resp.json()["availability"], resp.json()["availability_reason"]) == ("out_of_order", "AC broken")
    listed = next(r for r in (await db_client.get("/api/admin/rooms", headers=h)).json() if r["id"] == room.id)
    assert listed["availability"] == "out_of_order"

    resp = await db_client.patch(url, headers=h, json={"availability": "in_service", "reason": "ignored"})
    assert resp.json()["availability_reason"] is None
    actions = (await db_session.execute(
        select(AuditLog.after).where(AuditLog.action == "room.availability").order_by(AuditLog.id)
    )).scalars().all()
    assert actions == [
        {"availability": "out_of_order", "availability_reason": "AC broken"},
        {"availability": "in_service", "availability_reason": None},
    ]


# ── Tasks ─────────────────────────────────────────────────────────────────────

async def test_task_lifecycle(db_client, db_session, maid, today):
    manager = await make_user(db_session, role="manager")
    room = await make_room(db_session)
    room_id, maid_id, maid_name = room.id, maid.id, maid.full_name
    h = auth_headers_for(manager)
    resp = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={
        "room_id": room_id, "kind": "pickup", "notes": "Extra towels", "assigned_to": maid_id,
    })
    assert resp.status_code == 201, resp.text
    task = resp.json()
    assert (task["status"], task["due_date"], task["assigned_to_name"]) == ("open", today.isoformat(), maid_name)
    assert (await _room(db_session, room_id)).hk_status == "pickup"

    mh = auth_headers_for(maid)
    url = f"/api/admin/housekeeping/tasks/{task['id']}"
    started = (await db_client.patch(url, headers=mh, json={"status": "in_progress"})).json()
    assert started["status"] == "in_progress" and started["started_at"]
    done = (await db_client.patch(url, headers=mh, json={"status": "done"})).json()
    assert done["status"] == "done" and done["completed_by_name"] == maid_name
    assert (await _room(db_session, room_id)).hk_status == "clean"

    again = await db_client.patch(url, headers=mh, json={"status": "open"})
    assert again.status_code == 422 and _code(again) == "ILLEGAL_STATE_TRANSITION"

    actions = (await db_session.execute(
        select(AuditLog.action).where(AuditLog.entity == "hk_task", AuditLog.entity_id == task["id"]).order_by(AuditLog.id)
    )).scalars().all()
    assert actions == ["hk_task.create", "hk_task.update", "hk_task.update"]


async def test_passed_inspection_makes_the_room_inspected(db_client, db_session, maid):
    room_id = (await make_room(db_session)).id
    h = auth_headers_for(maid)
    task = (await db_client.post("/api/admin/housekeeping/tasks", headers=h,
                                 json={"room_id": room_id, "kind": "inspection"})).json()
    await db_client.patch(f"/api/admin/housekeeping/tasks/{task['id']}", headers=h, json={"status": "done"})
    assert (await _room(db_session, room_id)).hk_status == "inspected"


async def test_task_rules(db_client, db_session, maid, desk, today):
    room = await make_room(db_session)
    h = auth_headers_for(maid)
    bad_kind = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={"room_id": room.id, "kind": "departure"})
    assert bad_kind.status_code == 422
    past = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={
        "room_id": room.id, "kind": "pickup", "due_date": (today - timedelta(days=1)).isoformat()})
    assert past.status_code == 422 and _code(past) == "INVALID_DATE"
    wrong_person = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={
        "room_id": room.id, "kind": "pickup", "assigned_to": desk.id})
    assert wrong_person.status_code == 422 and _code(wrong_person) == "INVALID_ASSIGNEE"
    no_room = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={"room_id": 999999, "kind": "pickup"})
    assert no_room.status_code == 404

    task = (await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={
        "room_id": room.id, "kind": "pickup", "assigned_to": maid.id})).json()
    unassigned = await db_client.patch(f"/api/admin/housekeeping/tasks/{task['id']}", headers=h, json={"assigned_to": None})
    assert unassigned.json()["assigned_to"] is None and unassigned.json()["status"] == "open"


# ── Permissions ───────────────────────────────────────────────────────────────

@pytest.mark.parametrize("role,can_clean,can_block", [
    ("admin", True, True), ("manager", True, True), ("housekeeping", True, False),
    ("maintenance", False, True), ("front_desk", False, False), ("viewer", False, False),
])
async def test_who_can_change_rooms(db_client, db_session, role, can_clean, can_block):
    user = await make_user(db_session, role=role)
    room = await make_room(db_session)
    h = auth_headers_for(user)
    assert (await db_client.get("/api/admin/housekeeping/board", headers=h)).status_code == 200
    clean = await db_client.patch(f"/api/admin/rooms/{room.id}/housekeeping", headers=h, json={"hk_status": "dirty"})
    assert clean.status_code == (200 if can_clean else 403)
    block = await db_client.patch(f"/api/admin/rooms/{room.id}/availability", headers=h,
                                  json={"availability": "out_of_service", "reason": "Painting"})
    assert block.status_code == (200 if can_block else 403)
    task = await db_client.post("/api/admin/housekeeping/tasks", headers=h, json={"room_id": room.id, "kind": "pickup"})
    assert task.status_code == (201 if can_clean else 403)


async def test_guests_cannot_see_the_board(db_client, guest):
    assert (await db_client.get("/api/admin/housekeeping/board", headers=auth_headers_for(guest))).status_code == 403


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


def test_migration_starts_maintenance_rooms_out_of_order_and_downgrades(migrated_db: str):
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_hk").render_as_string(hide_password=False)
    recreate_and_migrate(scratch, BEFORE_HK)
    _run(scratch, [
        "INSERT INTO rooms (id, room_number, room_type, price_per_night, status, is_active) VALUES "
        "(1, 'H1', 'single', 400, 'available', true), (2, 'H2', 'single', 400, 'maintenance', true)",
    ])
    command.upgrade(alembic_config(scratch), "head")
    rows = _run(scratch, [], "SELECT id, hk_status::text, availability::text, availability_reason FROM rooms ORDER BY id")
    assert [tuple(r) for r in rows] == [(1, "clean", "in_service", None), (2, "clean", "out_of_order", "Under maintenance")]

    command.downgrade(alembic_config(scratch), BEFORE_HK)
    types = {r[0] for r in _run(scratch, [], "SELECT typname FROM pg_type WHERE typname LIKE 'room_%' OR typname LIKE 'hk_%'")}
    assert not types & {"room_hk_status", "room_availability", "hk_task_kind", "hk_task_status"}
    command.upgrade(alembic_config(scratch), "head")
