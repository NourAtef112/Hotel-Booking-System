"""
/api/admin error contract: every 4xx is {"detail": {"error_code", "message"}}
(or the global VALIDATION_ERROR shape for schema failures), with a specific
code per failure, so the dashboard can show the server's message as-is.

Runs on the in-memory harness: AdminRepository methods are monkeypatched.
Real constraint violations are covered by tests/db.
"""

from __future__ import annotations

from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy.exc import IntegrityError

from app.api import admin_errors
from app.repositories.admin_repo import AdminRepository

D0 = date.today() + timedelta(days=30)


def _booking(status="pending", **kw):
    return SimpleNamespace(
        id=kw.get("id", 7), user_id=1, room_id=kw.get("room_id", 1), user=None,
        check_in=kw.get("check_in", D0), check_out=kw.get("check_out", D0 + timedelta(days=2)),
        status=status, special_requests="Manual booking for guest: Ada|ada@example.org|",
        guest_id=None, phone_number=None, university_id=None, national_id=None, total_price=1000,
    )


def _code(resp):
    body = resp.json()
    return body["detail"]["error_code"] if "detail" in body else body["error_code"]


@pytest.fixture
def stored(monkeypatch):
    """A single booking the fake repository returns; set .value to change it."""
    holder = SimpleNamespace(value=_booking())

    async def get_booking_with_user(self, booking_id):
        return holder.value if holder.value and booking_id == holder.value.id else None

    async def update_booking_status(self, booking_id, new_status):
        holder.value.status = new_status
        return holder.value

    monkeypatch.setattr(AdminRepository, "get_booking_with_user", get_booking_with_user)
    monkeypatch.setattr(AdminRepository, "update_booking_status", update_booking_status)
    return holder


# ── Status changes ────────────────────────────────────────────────────────────

def test_unknown_status_is_a_validation_error(client, admin_headers, stored):
    resp = client.patch("/api/admin/bookings/7/status", json={"status": "occupied"}, headers=admin_headers)
    assert resp.status_code == 422
    assert _code(resp) == "VALIDATION_ERROR"


@pytest.mark.parametrize("target", ["checked_in", "checked_out", "no_show"])
def test_front_desk_statuses_need_the_front_desk_actions(client, admin_headers, stored, target):
    resp = client.patch("/api/admin/bookings/7/status", json={"status": target}, headers=admin_headers)
    assert resp.status_code == 422
    assert _code(resp) == "USE_FRONT_DESK_ACTION"


@pytest.mark.parametrize("current,target", [
    ("cancelled", "confirmed"),
    ("cancelled", "pending"),
    ("completed", "cancelled"),
    ("completed", "confirmed"),
    ("rejected", "confirmed"),
    ("pending", "completed"),
    ("confirmed", "pending"),
])
def test_illegal_transitions_are_rejected(client, admin_headers, stored, current, target):
    stored.value = _booking(status=current)
    resp = client.patch("/api/admin/bookings/7/status", json={"status": target}, headers=admin_headers)
    assert resp.status_code == 422
    assert _code(resp) == "ILLEGAL_STATE_TRANSITION"
    assert current in resp.json()["detail"]["message"]
    assert stored.value.status == current  # nothing written


@pytest.mark.parametrize("current,target", [
    ("pending", "confirmed"),
    ("pending", "rejected"),
    ("pending", "cancelled"),
    ("confirmed", "completed"),
    ("confirmed", "cancelled"),
])
def test_legal_transitions_succeed(client, admin_headers, stored, current, target):
    stored.value = _booking(status=current)
    resp = client.patch("/api/admin/bookings/7/status", json={"status": target}, headers=admin_headers)
    assert resp.status_code == 200, resp.text
    assert resp.json()["status"] == target


def test_status_of_missing_booking_is_404(client, admin_headers, stored):
    resp = client.patch("/api/admin/bookings/999/status", json={"status": "confirmed"}, headers=admin_headers)
    assert resp.status_code == 404
    assert _code(resp) == "BOOKING_NOT_FOUND"


# ── Editing a booking ─────────────────────────────────────────────────────────

def test_edit_with_bad_date_format(client, admin_headers, stored):
    resp = client.patch("/api/admin/bookings/7", json={"start_date": "12/01/2027"}, headers=admin_headers)
    assert resp.status_code == 422
    assert _code(resp) == "INVALID_DATE"


def test_edit_that_inverts_the_range_against_the_stored_end_date(client, admin_headers, stored):
    # Only start_date is sent; it lands after the booking's existing check_out.
    late = (D0 + timedelta(days=5)).isoformat()
    resp = client.patch("/api/admin/bookings/7", json={"start_date": late}, headers=admin_headers)
    assert resp.status_code == 422
    assert _code(resp) == "INVALID_DATE_RANGE"


def test_edit_missing_booking_is_404(client, admin_headers, stored):
    resp = client.patch("/api/admin/bookings/999", json={"end_date": D0.isoformat()}, headers=admin_headers)
    assert resp.status_code == 404
    assert _code(resp) == "BOOKING_NOT_FOUND"


# ── Manual bookings ───────────────────────────────────────────────────────────

def _manual(**over):
    body = {"guest_name": "Ada", "room_id": 1,
            "start_date": D0.isoformat(), "end_date": (D0 + timedelta(days=2)).isoformat()}
    body.update(over)
    return body


def test_manual_booking_with_inverted_dates(client, admin_headers):
    resp = client.post("/api/admin/bookings/manual", headers=admin_headers,
                       json=_manual(end_date=D0.isoformat()))
    assert resp.status_code == 422
    assert _code(resp) == "INVALID_DATE_RANGE"


@pytest.mark.parametrize("room", [None, SimpleNamespace(id=1, is_active=False)])
def test_manual_booking_for_missing_or_deleted_room(client, admin_headers, monkeypatch, room):
    async def get_room(self, room_id):
        return room
    monkeypatch.setattr(AdminRepository, "get_room", get_room)

    resp = client.post("/api/admin/bookings/manual", headers=admin_headers, json=_manual())
    assert resp.status_code == 404
    assert _code(resp) == "ROOM_NOT_FOUND"


# ── Rooms ─────────────────────────────────────────────────────────────────────

def test_room_type_outside_the_enum_is_rejected(client, admin_headers):
    resp = client.post("/api/admin/rooms", headers=admin_headers,
                       json={"room_number": "F1", "type": "family", "price_per_night": 100})
    assert resp.status_code == 422
    assert _code(resp) == "VALIDATION_ERROR"


def test_update_missing_room_is_404(client, admin_headers, monkeypatch):
    async def missing(self, *args):
        return None
    monkeypatch.setattr(AdminRepository, "get_room", missing)
    monkeypatch.setattr(AdminRepository, "update_room", missing)

    resp = client.patch("/api/admin/rooms/42", headers=admin_headers, json={"price_per_night": 10})
    assert resp.status_code == 404
    assert _code(resp) == "ROOM_NOT_FOUND"


# ── Constraint-name mapping (unit) ────────────────────────────────────────────

class _DriverError(Exception):
    def __init__(self, constraint_name):
        super().__init__(f"violates constraint {constraint_name}")
        self.constraint_name = constraint_name


@pytest.mark.parametrize("constraint,code,status", [
    (admin_errors.OVERLAP, "BOOKING_OVERLAP", 409),
    (admin_errors.DATES_VALID, "INVALID_DATE_RANGE", 422),
    (admin_errors.ROOM_FK, "ROOM_NOT_FOUND", 404),
    (admin_errors.ROOM_NUMBER_UNIQUE, "ROOM_NUMBER_TAKEN", 409),
    ("some_future_constraint", "CONFLICT", 409),
])
def test_integrity_errors_map_by_constraint_name(constraint, code, status):
    # SQLAlchemy's asyncpg adapter wraps the driver error as __cause__ of exc.orig.
    orig = Exception("wrapped")
    orig.__cause__ = _DriverError(constraint)
    err = admin_errors.from_integrity_error(IntegrityError("stmt", {}, orig), room_id=3, room_number="A1")
    assert (err.status_code, err.detail["error_code"]) == (status, code)


def test_integrity_error_falls_back_to_message_text():
    exc = IntegrityError("stmt", {}, Exception('conflicting key value violates exclusion constraint "bookings_no_overlap"'))
    assert admin_errors.from_integrity_error(exc).detail["error_code"] == "BOOKING_OVERLAP"
