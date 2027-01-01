"""Staff roles and permissions (roadmap item 5) against a real database."""

from __future__ import annotations

import pytest
from app.core.permissions import ALL_ROLES, STAFF_ROLES, Perm, has_perm
from app.models.models import User
from tests.db.factories import auth_headers_for, make_user

MISSING = 999_999

# (method, path, permission needed, json body). Bodies aim at ids that don't
# exist, so an allowed call ends in a 4xx that isn't 403 and changes nothing.
ENDPOINTS = [
    ("get", "/api/admin/rooms", Perm.ROOMS_VIEW, None),
    ("post", "/api/admin/rooms", Perm.ROOMS_MANAGE, {"room_number": "", "type": "single", "price_per_night": 1}),
    ("patch", f"/api/admin/rooms/{MISSING}", Perm.ROOMS_MANAGE, {"price_per_night": 10}),
    ("delete", f"/api/admin/rooms/{MISSING}", Perm.ROOMS_MANAGE, None),
    ("get", "/api/admin/bookings", Perm.BOOKINGS_VIEW, None),
    ("post", "/api/admin/bookings/manual", Perm.BOOKINGS_CREATE,
     {"guest_name": "X", "room_id": MISSING, "start_date": "2030-01-01", "end_date": "2030-01-02"}),
    ("patch", f"/api/admin/bookings/{MISSING}", Perm.BOOKINGS_EDIT, {"guest_name": "Y"}),
    ("patch", f"/api/admin/bookings/{MISSING}/status", Perm.BOOKINGS_STATUS, {"status": "confirmed"}),
    ("get", "/api/admin/stats/overview", Perm.BOOKINGS_VIEW, None),
    ("get", "/api/admin/stats/revenue", Perm.BOOKINGS_VIEW, None),
    ("get", "/api/admin/rooms/unavailable?date_from=2030-01-01&date_to=2030-01-02", Perm.BOOKINGS_VIEW, None),
    ("get", f"/api/admin/rooms/{MISSING}/activity", Perm.BOOKINGS_VIEW, None),
    ("get", "/api/admin/guests", Perm.GUESTS_VIEW, None),
    ("get", f"/api/admin/guests/{MISSING}", Perm.GUESTS_VIEW, None),
    ("post", f"/api/admin/guests/{MISSING}/reveal-pii", Perm.GUESTS_VIEW_PII, None),
    ("patch", f"/api/admin/guests/{MISSING}", Perm.GUESTS_EDIT, {"notes": "x"}),
    ("get", f"/api/admin/guests/{MISSING}/duplicates", Perm.GUESTS_VIEW, None),
    ("post", f"/api/admin/guests/{MISSING}/merge", Perm.GUESTS_MANAGE, {"from_id": MISSING + 1}),
    ("get", "/api/admin/messages", Perm.MESSAGES_VIEW, None),
    ("patch", f"/api/admin/messages/{MISSING}", Perm.MESSAGES_MANAGE, {"is_read": True}),
    ("get", "/api/admin/staff", Perm.STAFF_MANAGE, None),
    ("get", "/api/admin/staff/roles", Perm.STAFF_MANAGE, None),
    ("post", f"/api/admin/staff/{MISSING}/reset-password", Perm.STAFF_MANAGE, None),
    ("get", "/api/v1/admin/bookings", Perm.BOOKINGS_VIEW, None),
    ("get", "/api/admin/audit", Perm.AUDIT_VIEW, None),
    ("get", "/api/admin/reports/summary", Perm.REPORTS_VIEW, None),
    ("get", "/api/admin/reports/daily", Perm.REPORTS_VIEW, None),
    ("get", f"/api/admin/bookings/{MISSING}/folio", Perm.PAYMENTS_VIEW, None),
    ("post", f"/api/admin/bookings/{MISSING}/charges", Perm.PAYMENTS_TAKE, {"description": "Laundry", "amount": 5}),
    ("post", f"/api/admin/bookings/{MISSING}/payments", Perm.PAYMENTS_TAKE, {"amount": 5, "method": "cash"}),
    ("post", f"/api/admin/bookings/{MISSING}/charges/1/void", Perm.PAYMENTS_REFUND, {"reason": "mistake"}),
    ("post", f"/api/admin/bookings/{MISSING}/payments/1/refund", Perm.PAYMENTS_REFUND,
     {"amount": 5, "method": "cash", "reason": "mistake"}),
    ("get", f"/api/admin/bookings/{MISSING}/messages", Perm.GUESTS_VIEW, None),
    ("post", f"/api/admin/bookings/{MISSING}/messages", Perm.GUESTS_MESSAGE, {"channel": "email", "body": "x"}),
    ("get", "/api/admin/night-audit", Perm.NIGHT_AUDIT_VIEW, None),
    ("get", "/api/admin/night-audit/days", Perm.NIGHT_AUDIT_VIEW, None),
    ("post", "/api/admin/night-audit/close", Perm.NIGHT_AUDIT_RUN, {"day": "2999-01-01"}),
    ("delete", "/api/admin/night-audit/2020-01-01", Perm.NIGHT_AUDIT_REOPEN, None),
    ("get", "/api/admin/maintenance/tickets", Perm.MAINTENANCE_VIEW, None),
    ("post", "/api/admin/maintenance/tickets", Perm.MAINTENANCE_REPORT, {"room_id": MISSING, "title": "x"}),
    ("patch", f"/api/admin/maintenance/tickets/{MISSING}", Perm.MAINTENANCE_MANAGE, {"status": "done"}),
    ("post", f"/api/admin/maintenance/tickets/{MISSING}/block", Perm.ROOMS_AVAILABILITY,
     {"start_date": "2030-01-01", "end_date": "2030-01-02"}),
]


@pytest.mark.parametrize("role", ALL_ROLES)
async def test_role_endpoint_matrix(db_client, db_session, role):
    user = await make_user(db_session, role=role)
    headers = auth_headers_for(user)
    for method, path, perm, body in ENDPOINTS:
        kwargs = {"headers": headers}
        if body is not None:
            kwargs["json"] = body
        resp = await getattr(db_client, method)(path, **kwargs)
        where = f"{role} {method.upper()} {path}"
        if role == "guest":
            assert resp.status_code == 403 and resp.json()["detail"]["error_code"] == "NOT_STAFF", where
        elif has_perm(role, perm):
            assert resp.status_code != 403 and resp.status_code < 500, f"{where} → {resp.status_code} {resp.text}"
        else:
            assert resp.status_code == 403, f"{where} → {resp.status_code}"
            assert resp.json()["detail"]["error_code"] == "FORBIDDEN", where


async def test_me_lists_permissions(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    me = (await db_client.get("/api/v1/auth/me", headers=auth_headers_for(desk))).json()
    assert me["role"] == "front_desk"
    assert "bookings.create" in me["permissions"] and "rooms.manage" not in me["permissions"]

    guest = await make_user(db_session)
    me = (await db_client.get("/api/v1/auth/me", headers=auth_headers_for(guest))).json()
    assert me["permissions"] == []


async def test_deactivated_account_is_shut_out_at_once(db_client, db_session):
    desk = await make_user(db_session, role="front_desk", email="desk@test.ejust.edu.eg", password="DeskPass1!")
    headers = auth_headers_for(desk)
    assert (await db_client.get("/api/admin/bookings", headers=headers)).status_code == 200

    desk.is_active = False
    await db_session.flush()
    resp = await db_client.get("/api/admin/bookings", headers=headers)
    assert resp.status_code == 401 and resp.json()["detail"]["error_code"] == "ACCOUNT_DISABLED"

    login = await db_client.post("/api/v1/auth/login", json={"email": desk.email, "password": "DeskPass1!"})
    assert login.status_code == 401 and "deactivated" in login.text
    wrong = await db_client.post("/api/v1/auth/login", json={"email": desk.email, "password": "nope-nope"})
    assert "deactivated" not in wrong.text  # no hint without the right password


# ── Staff management ──────────────────────────────────────────────────────────

async def test_manager_creates_and_manages_staff(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    h = auth_headers_for(manager)

    created = await db_client.post("/api/admin/staff", headers=h, json={
        "email": "New.Desk@test.ejust.edu.eg", "full_name": "New Desk", "role": "front_desk",
    })
    assert created.status_code == 201, created.text
    body = created.json()
    temp = body["temporary_password"]
    assert body["member"]["email"] == "new.desk@test.ejust.edu.eg" and len(temp) >= 12
    staff_id = body["member"]["id"]

    login = await db_client.post("/api/v1/auth/login", json={"email": "new.desk@test.ejust.edu.eg", "password": temp})
    assert login.status_code == 200

    dup = await db_client.post("/api/admin/staff", headers=h, json={
        "email": "new.desk@test.ejust.edu.eg", "full_name": "Again", "role": "viewer",
    })
    assert dup.status_code == 409 and dup.json()["detail"]["error_code"] == "EMAIL_TAKEN"

    upd = await db_client.patch(f"/api/admin/staff/{staff_id}", headers=h, json={"role": "housekeeping"})
    assert upd.json()["role"] == "housekeeping"

    reset = await db_client.post(f"/api/admin/staff/{staff_id}/reset-password", headers=h)
    new_temp = reset.json()["temporary_password"]
    assert (await db_client.post("/api/v1/auth/login", json={"email": "new.desk@test.ejust.edu.eg", "password": temp})).status_code == 401
    assert (await db_client.post("/api/v1/auth/login", json={"email": "new.desk@test.ejust.edu.eg", "password": new_temp})).status_code == 200

    off = await db_client.post(f"/api/admin/staff/{staff_id}/deactivate", headers=h)
    assert off.json()["is_active"] is False
    on = await db_client.post(f"/api/admin/staff/{staff_id}/activate", headers=h)
    assert on.json()["is_active"] is True

    listed = (await db_client.get("/api/admin/staff", headers=h)).json()
    assert {m["id"] for m in listed} >= {manager.id, staff_id}
    assert all(m["role"] != "guest" for m in listed)

    guest = await make_user(db_session)
    assert (await db_client.patch(f"/api/admin/staff/{guest.id}", headers=h, json={"full_name": "x"})).status_code == 404


async def test_staff_safety_rules(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    admin = await make_user(db_session, role="admin")
    h = auth_headers_for(manager)

    # Can't act on yourself.
    r = await db_client.post(f"/api/admin/staff/{manager.id}/deactivate", headers=h)
    assert r.status_code == 422 and r.json()["detail"]["error_code"] == "CANNOT_CHANGE_SELF"
    r = await db_client.patch(f"/api/admin/staff/{manager.id}", headers=h, json={"role": "viewer"})
    assert r.json()["detail"]["error_code"] == "CANNOT_CHANGE_SELF"

    # Only admins touch admin accounts or hand out the admin role.
    for r in (
        await db_client.post("/api/admin/staff", headers=h, json={"email": "a2@test.ejust.edu.eg", "full_name": "A", "role": "admin"}),
        await db_client.post(f"/api/admin/staff/{admin.id}/deactivate", headers=h),
        await db_client.post(f"/api/admin/staff/{admin.id}/reset-password", headers=h),
        await db_client.patch(f"/api/admin/staff/{admin.id}", headers=h, json={"full_name": "Renamed"}),
    ):
        assert r.status_code == 403, r.text
    r = await db_client.post("/api/admin/staff", headers=auth_headers_for(admin),
                             json={"email": "a2@test.ejust.edu.eg", "full_name": "A", "role": "admin"})
    assert r.status_code == 201


def test_every_staff_role_is_in_the_database_enum():
    col = User.__table__.c.role.type
    assert set(STAFF_ROLES) | {"guest"} == set(col.enums)
