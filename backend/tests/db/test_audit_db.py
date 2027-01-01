"""Audit log (roadmap item 6) against a real database."""

from __future__ import annotations

from sqlalchemy import select

from app.models.models import AuditLog, Booking
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user


async def _entries(session, **where) -> list[AuditLog]:
    stmt = select(AuditLog).order_by(AuditLog.id)
    for k, v in where.items():
        stmt = stmt.where(getattr(AuditLog, k) == v)
    return list((await session.execute(stmt)).scalars().all())


async def test_room_changes_are_recorded_with_only_what_changed(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    h = auth_headers_for(manager)
    created = await db_client.post("/api/admin/rooms", headers=h, json={"room_number": "A501", "type": "single", "price_per_night": 400})
    room_id = created.json()["id"]
    await db_client.patch(f"/api/admin/rooms/{room_id}", headers=h, json={"price_per_night": 450, "room_number": "A501"})
    await db_client.delete(f"/api/admin/rooms/{room_id}", headers=h)

    create, update, delete = await _entries(db_session, entity="room", entity_id=room_id)
    assert (create.action, create.user_id, create.before) == ("room.create", manager.id, None)
    assert create.after["room_number"] == "A501" and create.after["price_per_night"] == 400.0
    assert update.before == {"price_per_night": 400.0} and update.after == {"price_per_night": 450.0}
    assert delete.action == "room.delete" and delete.after == {"is_active": False}
    assert update.ip  # the test client's address


async def test_manual_booking_records_creator_and_masks_ids(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    room = await make_room(db_session)
    resp = await db_client.post("/api/admin/bookings/manual", headers=auth_headers_for(desk), json={
        "guest_name": "Ali", "guest_email": "ali@example.org", "national_id": "29801011234567",
        "room_id": room.id, "start_date": days_from_today(10).isoformat(), "end_date": days_from_today(12).isoformat(),
    })
    booking_id = resp.json()["id"]
    booking = (await db_session.execute(select(Booking).where(Booking.id == booking_id))).scalar_one()
    assert booking.created_by == desk.id and booking.user_id == desk.id

    (entry,) = await _entries(db_session, entity="booking", entity_id=booking_id)
    assert entry.action == "booking.create" and entry.user_id == desk.id
    assert entry.after["guest_name"] == "Ali" and entry.after["national_id"] == "•••• 4567"

    # Edit: only the changed fields, never the raw ID.
    await db_client.patch(f"/api/admin/bookings/{booking_id}", headers=auth_headers_for(desk), json={
        "end_date": days_from_today(13).isoformat(), "guest_phone": "0100", "national_id": "30001011239999",
    })
    await db_client.patch(f"/api/admin/bookings/{booking_id}/status", headers=auth_headers_for(desk), json={"status": "cancelled"})
    _, edit, status = await _entries(db_session, entity="booking", entity_id=booking_id)
    assert edit.action == "booking.update"
    assert set(edit.after) == {"check_out", "guest_phone", "national_id", "total_price"}, edit.after
    assert edit.after["national_id"] == "•••• 9999" and edit.before["national_id"] == "•••• 4567"
    assert status.before == {"status": "confirmed"} and status.after == {"status": "cancelled"}
    everything = str([(e.before, e.after) for e in await _entries(db_session)])
    assert "29801011234567" not in everything and "30001011239999" not in everything


async def test_failed_change_leaves_no_entry(db_client, db_session, admin_user, admin_headers):
    room = await make_room(db_session)
    await make_booking(db_session, user=admin_user, room=room, check_in=days_from_today(30), nights=3)
    before = len(await _entries(db_session))
    clash = await db_client.post("/api/admin/bookings/manual", headers=admin_headers, json={
        "guest_name": "Late", "room_id": room.id,
        "start_date": days_from_today(31).isoformat(), "end_date": days_from_today(32).isoformat(),
    })
    assert clash.status_code == 409
    assert len(await _entries(db_session)) == before


async def test_website_booking_is_recorded(db_client, db_session):
    student = await make_user(db_session)
    room = await make_room(db_session)
    resp = await db_client.post("/api/v1/bookings/", headers=auth_headers_for(student), json={
        "room_id": room.id, "start_date": days_from_today(40).isoformat(), "end_date": days_from_today(41).isoformat(),
    })
    booking_id = resp.json()["id"]
    booking = (await db_session.execute(select(Booking).where(Booking.id == booking_id))).scalar_one()
    assert booking.created_by == student.id
    (entry,) = await _entries(db_session, entity="booking", entity_id=booking_id)
    assert entry.user_id == student.id and entry.after["source"] == "website"


async def test_staff_changes_and_staff_logins_are_recorded(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    h = auth_headers_for(manager)
    created = await db_client.post("/api/admin/staff", headers=h, json={
        "email": "audited@test.ejust.edu.eg", "full_name": "Audited", "role": "viewer", "password": "ViewPass1!",
    })
    uid = created.json()["member"]["id"]
    await db_client.patch(f"/api/admin/staff/{uid}", headers=h, json={"role": "front_desk"})
    await db_client.post(f"/api/admin/staff/{uid}/reset-password", headers=h)
    await db_client.post(f"/api/admin/staff/{uid}/deactivate", headers=h)

    actions = [(e.action, e.before, e.after) for e in await _entries(db_session, entity="user", entity_id=uid)]
    assert [a for a, _, _ in actions] == ["staff.create", "staff.update", "staff.reset_password", "staff.deactivate"]
    assert actions[1][1:] == ({"role": "viewer"}, {"role": "front_desk"})
    assert "ViewPass1!" not in str(actions)

    staffer = await make_user(db_session, role="housekeeping", email="hk@test.ejust.edu.eg", password="HkPass12!")
    guest = await make_user(db_session, email="g@test.ejust.edu.eg", password="GuestPass1!")
    await db_client.post("/api/v1/auth/login", json={"email": "hk@test.ejust.edu.eg", "password": "HkPass12!"})
    await db_client.post("/api/v1/auth/login", json={"email": "hk@test.ejust.edu.eg", "password": "wrong-pass"})
    await db_client.post("/api/v1/auth/login", json={"email": "g@test.ejust.edu.eg", "password": "GuestPass1!"})
    await db_client.post("/api/v1/auth/login", json={"email": "nobody@test.ejust.edu.eg", "password": "whatever1"})
    assert [e.action for e in await _entries(db_session, entity_id=staffer.id, entity="user")] == ["auth.login", "auth.login_failed"]
    assert await _entries(db_session, entity_id=guest.id, entity="user") == []


async def test_audit_endpoint_filters_and_permissions(db_client, db_session):
    manager = await make_user(db_session, role="manager", full_name="Mona Manager")
    h = auth_headers_for(manager)
    room = await make_room(db_session)
    for price in (410, 420, 430):
        await db_client.patch(f"/api/admin/rooms/{room.id}", headers=h, json={"price_per_night": price})

    page = (await db_client.get("/api/admin/audit", headers=h, params={"entity": "room", "entity_id": room.id})).json()
    assert page["total"] == 3
    assert [i["after"]["price_per_night"] for i in page["items"]] == [430.0, 420.0, 410.0]  # newest first
    assert page["items"][0]["user_name"] == "Mona Manager"

    paged = (await db_client.get("/api/admin/audit", headers=h, params={"entity": "room", "entity_id": room.id, "page_size": 2, "page": 2})).json()
    assert len(paged["items"]) == 1
    by_prefix = (await db_client.get("/api/admin/audit", headers=h, params={"action": "room.", "user_id": manager.id})).json()
    assert by_prefix["total"] == 3
    exact = (await db_client.get("/api/admin/audit", headers=h, params={"action": "room", "user_id": manager.id})).json()
    assert exact["total"] == 0
    today = days_from_today(0).isoformat()
    dated = (await db_client.get("/api/admin/audit", headers=h, params={"date_from": today, "date_to": today, "user_id": manager.id})).json()
    assert dated["total"] == 3

    viewer = await make_user(db_session, role="viewer")
    assert (await db_client.get("/api/admin/audit", headers=auth_headers_for(viewer))).status_code == 200
    desk = await make_user(db_session, role="front_desk")
    assert (await db_client.get("/api/admin/audit", headers=auth_headers_for(desk))).status_code == 403
