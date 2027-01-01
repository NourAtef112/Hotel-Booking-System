"""Smoke tests: the /api/admin endpoints against a real database.

These cover the dashboard's current contract end-to-end (HTTP → route →
repository → Postgres), so later Phase A changes have a baseline to diff
against.
"""

from __future__ import annotations

from sqlalchemy import select

from app.models.models import Booking
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user


async def test_guest_token_is_forbidden(db_client, db_session):
    guest = await make_user(db_session)
    resp = await db_client.get("/api/admin/bookings", headers=auth_headers_for(guest))
    assert resp.status_code == 403


async def test_list_rooms_hides_soft_deleted(db_client, db_session, admin_headers):
    live = await make_room(db_session, room_type="suite")
    gone = await make_room(db_session, is_active=False)

    resp = await db_client.get("/api/admin/rooms", headers=admin_headers)
    assert resp.status_code == 200
    ids = {r["id"] for r in resp.json()}
    assert live.id in ids and gone.id not in ids


async def test_create_room_and_duplicate_number(db_client, admin_headers):
    body = {"room_number": "Z901", "type": "vip_suite", "price_per_night": 1500}
    first = await db_client.post("/api/admin/rooms", json=body, headers=admin_headers)
    assert first.status_code == 201, first.text
    assert first.json()["type"] == "vip_suite"

    dup = await db_client.post("/api/admin/rooms", json=body, headers=admin_headers)
    assert dup.status_code == 409
    assert dup.json()["detail"]["error_code"] == "ROOM_NUMBER_TAKEN"


async def test_manual_booking_round_trip(db_client, db_session, admin_user, admin_headers):
    room = await make_room(db_session)
    body = {
        "guest_name": "Visiting Professor",
        "guest_email": "prof@example.org",
        "guest_phone": "+201000000000",
        "room_id": room.id,
        "start_date": days_from_today(20).isoformat(),
        "end_date": days_from_today(23).isoformat(),
    }
    created = await db_client.post("/api/admin/bookings/manual", json=body, headers=admin_headers)
    assert created.status_code == 201, created.text
    booking_id = created.json()["id"]

    listed = await db_client.get("/api/admin/bookings", headers=admin_headers)
    row = next(b for b in listed.json()["items"] if b["id"] == booking_id)
    assert row["guest_name"] == "Visiting Professor"
    assert row["guest_email"] == "prof@example.org"
    assert row["status"] == "confirmed"

    stored = (await db_session.execute(select(Booking).where(Booking.id == booking_id))).scalar_one()
    assert stored.user_id == admin_user.id  # proxy owner today; item 6 replaces this with created_by

    clash = await db_client.post("/api/admin/bookings/manual", json=body, headers=admin_headers)
    assert clash.status_code == 409
    assert clash.json()["detail"]["error_code"] == "BOOKING_OVERLAP"


async def test_status_transition_is_persisted_and_enforced(db_client, db_session, admin_headers):
    guest = await make_user(db_session)
    room = await make_room(db_session)
    booking = await make_booking(db_session, user=guest, room=room, status="pending")
    url = f"/api/admin/bookings/{booking.id}/status"

    ok = await db_client.patch(url, json={"status": "confirmed"}, headers=admin_headers)
    assert ok.status_code == 200, ok.text
    assert ok.json()["status"] == "confirmed"

    done = await db_client.patch(url, json={"status": "completed"}, headers=admin_headers)
    assert done.status_code == 200, done.text

    illegal = await db_client.patch(url, json={"status": "pending"}, headers=admin_headers)
    assert illegal.status_code == 422
    assert illegal.json()["detail"]["error_code"] == "ILLEGAL_STATE_TRANSITION"

    await db_session.refresh(booking)
    assert booking.status == "completed"
