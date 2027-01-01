"""Tape chart (roadmap item 9): the calendar window and moving / stretching bookings."""

from __future__ import annotations

from datetime import timedelta

import pytest
from sqlalchemy import select

from app.core.clock import local_today
from app.models.models import AuditLog
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def today(db_session):
    return await local_today(db_session)


@pytest.fixture
async def desk(db_session):
    return await make_user(db_session, role="front_desk")


@pytest.fixture
async def guest(db_session):
    return await make_user(db_session)


def _code(resp):
    return resp.json()["detail"]["error_code"]


def _iso(d):
    return d.isoformat()


# ── Calendar window ───────────────────────────────────────────────────────────

async def test_calendar_returns_bookings_touching_the_window(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    other = await make_room(db_session)
    d = lambda n: today + timedelta(days=n)  # noqa: E731
    before = await make_booking(db_session, user=guest, room=room, check_in=d(-5), check_out=d(0))     # ends at the window start
    across = await make_booking(db_session, user=guest, room=room, check_in=d(0), check_out=d(3))
    tail = await make_booking(db_session, user=guest, room=room, check_in=d(13), check_out=d(16))      # starts inside
    after = await make_booking(db_session, user=guest, room=other, check_in=d(14), check_out=d(15), status="pending")  # starts at the end
    gone = await make_booking(db_session, user=guest, room=other, check_in=d(1), nights=2, status="cancelled")
    missed = await make_booking(db_session, user=guest, room=other, check_in=d(4), nights=2, status="no_show")
    stayed = await make_booking(db_session, user=guest, room=other, check_in=d(-2), check_out=d(1), status="checked_out")

    resp = await db_client.get("/api/admin/bookings/calendar", headers=auth_headers_for(desk),
                               params={"date_from": _iso(d(0)), "date_to": _iso(d(14))})
    assert resp.status_code == 200, resp.text
    ids = {b["id"] for b in resp.json()}
    assert ids == {across.id, tail.id, stayed.id}
    assert not ids & {before.id, after.id, gone.id, missed.id}


@pytest.mark.parametrize("days,code", [(0, "INVALID_DATE_RANGE"), (-3, "INVALID_DATE_RANGE"), (93, "RANGE_TOO_LONG")])
async def test_calendar_window_rules(db_client, desk, today, days, code):
    resp = await db_client.get("/api/admin/bookings/calendar", headers=auth_headers_for(desk),
                               params={"date_from": _iso(today), "date_to": _iso(today + timedelta(days=days))})
    assert resp.status_code == 422 and _code(resp) == code


async def test_calendar_needs_bookings_view(db_client, guest, today):
    resp = await db_client.get("/api/admin/bookings/calendar", headers=auth_headers_for(guest),
                               params={"date_from": _iso(today), "date_to": _iso(today + timedelta(days=7))})
    assert resp.status_code == 403


# ── Moving and stretching ─────────────────────────────────────────────────────

async def test_move_to_another_room_and_dates_is_audited(db_client, db_session, desk, guest, today):
    a, b = await make_room(db_session), await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=a, check_in=today + timedelta(days=5), nights=2)
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=auth_headers_for(desk), json={
        "room_id": b.id, "start_date": _iso(today + timedelta(days=6)), "end_date": _iso(today + timedelta(days=9)),
    })
    assert resp.status_code == 200, resp.text
    body = resp.json()
    assert (body["room_id"], body["start_date"], body["end_date"]) == (
        b.id, _iso(today + timedelta(days=6)), _iso(today + timedelta(days=9)))
    entry = (await db_session.execute(
        select(AuditLog).where(AuditLog.entity_id == bk.id, AuditLog.action == "booking.update")
    )).scalar_one()
    assert set(entry.after) == {"room_id", "check_in", "check_out", "total_price"}


async def test_moving_onto_another_booking_is_a_conflict(db_client, db_session, desk, guest, today):
    a, b = await make_room(db_session), await make_room(db_session)
    await make_booking(db_session, user=guest, room=b, check_in=today + timedelta(days=5), nights=3)
    bk = await make_booking(db_session, user=guest, room=a, check_in=today + timedelta(days=6), nights=2)
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=auth_headers_for(desk), json={"room_id": b.id})
    assert resp.status_code == 409 and _code(resp) == "BOOKING_OVERLAP"


async def test_moving_to_an_unknown_room(db_client, db_session, desk, guest, today):
    room = await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=5), nights=2)
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=auth_headers_for(desk), json={"room_id": 999999})
    assert resp.status_code == 404 and _code(resp) == "ROOM_NOT_FOUND"


@pytest.mark.parametrize("status", ["checked_out", "completed", "cancelled", "rejected", "no_show"])
async def test_finished_bookings_cannot_be_moved(db_client, db_session, desk, guest, today, status):
    a, b = await make_room(db_session), await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=a, check_in=today - timedelta(days=3), nights=2, status=status)
    h = auth_headers_for(desk)
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=h, json={"room_id": b.id})
    assert resp.status_code == 422 and _code(resp) == "BOOKING_LOCKED"
    # Guest details can still be corrected.
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=h, json={"guest_phone": "0100"})
    assert resp.status_code == 200


async def test_checked_in_guest_can_only_change_departure(db_client, db_session, desk, guest, today):
    a, b = await make_room(db_session), await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=a, check_in=today - timedelta(days=1), nights=3, status="checked_in")
    h = auth_headers_for(desk)
    url = f"/api/admin/bookings/{bk.id}"
    extend = await db_client.patch(url, headers=h, json={"end_date": _iso(today + timedelta(days=5))})
    assert extend.status_code == 200 and extend.json()["end_date"] == _iso(today + timedelta(days=5))
    same_start = await db_client.patch(url, headers=h, json={
        "start_date": _iso(today - timedelta(days=1)), "end_date": _iso(today + timedelta(days=4))})
    assert same_start.status_code == 200
    for body in ({"room_id": b.id}, {"start_date": _iso(today)}):
        resp = await db_client.patch(url, headers=h, json=body)
        assert resp.status_code == 422 and _code(resp) == "STAY_STARTED"
    past = await db_client.patch(url, headers=h, json={"end_date": _iso(today)})
    assert past.status_code == 200   # due out today is fine
    # Overdue guest: today is the earliest the departure can be.
    bk2 = await make_booking(db_session, user=guest, room=b, check_in=today - timedelta(days=4), check_out=today - timedelta(days=1),
                             status="checked_in")
    resp = await db_client.patch(f"/api/admin/bookings/{bk2.id}", headers=h,
                                 json={"end_date": _iso(today - timedelta(days=2))})
    assert resp.status_code == 422 and _code(resp) == "INVALID_DATE_RANGE"


async def test_viewers_cannot_move_bookings(db_client, db_session, guest, today):
    viewer = await make_user(db_session, role="viewer")
    room = await make_room(db_session)
    bk = await make_booking(db_session, user=guest, room=room, check_in=today + timedelta(days=5), nights=2)
    resp = await db_client.patch(f"/api/admin/bookings/{bk.id}", headers=auth_headers_for(viewer),
                                 json={"end_date": _iso(today + timedelta(days=8))})
    assert resp.status_code == 403
