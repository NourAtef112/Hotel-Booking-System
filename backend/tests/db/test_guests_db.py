"""Guest profiles (roadmap item 4) against a real database.

Covers the data migration that builds `guests` from existing bookings, the
find-or-create matching rules, the /api/admin/guests endpoints, masking of
national IDs, and that every way of creating a booking links a guest.
"""

from __future__ import annotations

import asyncio
from datetime import date, timedelta

from alembic import command
from sqlalchemy import select, text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from app.models.models import Booking, Guest
from app.repositories.guest_repo import GuestRepository
from tests.db.conftest import alembic_config, recreate_and_migrate
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user

BEFORE_GUESTS = "d5e6f7a8b9c0"
GUESTS = "e6f7a8b9c0d1"


# ── Data migration ────────────────────────────────────────────────────────────

def _run(url: str, statements: list[tuple[str, dict]] | None = None, query: str | None = None):
    async def go():
        engine = create_async_engine(url, poolclass=NullPool)
        async with engine.begin() as conn:
            for sql, params in statements or []:
                await conn.execute(text(sql), params)
            result = (await conn.execute(text(query))).mappings().all() if query else None
        await engine.dispose()
        return result
    return asyncio.run(go())


def test_backfill_builds_one_guest_per_person(migrated_db: str):
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_guests").render_as_string(hide_password=False)
    recreate_and_migrate(scratch, BEFORE_GUESTS)

    d = date.today() + timedelta(days=30)
    user = "INSERT INTO users (id, email, full_name, role, is_active) VALUES (:id, :email, :name, :role, true)"
    room = "INSERT INTO rooms (id, room_number, room_type, price_per_night, status, is_active) VALUES (:id, :n, 'single', 400, 'available', true)"
    bk = ("INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, total_price, special_requests, "
          "phone_number, university_id, national_id) VALUES (:id, :u, :r, :ci, :co, :s, :p, :sr, :ph, :uni, :nid)")

    def booking(i, u, r, offset, sr=None, ph=None, uni=None, nid=None, status="confirmed"):
        ci = d + timedelta(days=offset)
        return (bk, {"id": i, "u": u, "r": r, "ci": ci, "co": ci + timedelta(days=2), "s": status,
                     "p": 0 if sr else 800, "sr": sr, "ph": ph, "uni": uni, "nid": nid})

    _run(scratch, [
        (user, {"id": 1, "email": "staff@ejust.edu.eg", "name": "Front Desk", "role": "admin"}),
        (user, {"id": 2, "email": "Student@EJUST.edu.eg", "name": "Sara Student", "role": "guest"}),
        (room, {"id": 1, "n": "101"}),
        (room, {"id": 2, "n": "102"}),
        # The same visitor booked twice by staff, e-mail typed differently.
        booking(1, 1, 1, 0, sr="Manual booking for guest: Ali Visitor|ali@example.org|"),
        booking(2, 1, 1, 10, sr="Manual booking for guest: Ali V.|ALI@example.org |+20 100 123 4567"),
        # A third staff booking matched on phone only (formatting differs).
        booking(3, 1, 2, 0, sr="Manual booking for guest: Ali|| +20-100-123-4567"),
        # A different visitor, no contact details.
        booking(4, 1, 2, 10, sr="Manual booking for guest: Mona||"),
        # Guest-site bookings by one account; the second adds the national ID.
        booking(5, 2, 1, 20, ph="01012345678", uni="2020-001"),
        booking(6, 2, 2, 20, nid="29801011234567", status="pending"),
        # Staff booked for the student too: matched to her profile by e-mail.
        booking(7, 1, 2, 30, sr="Manual booking for guest: Sara|student@ejust.edu.eg|"),
    ])

    command.upgrade(alembic_config(scratch), GUESTS)

    guests = _run(scratch, query="SELECT * FROM guests ORDER BY id")
    links = {r["id"]: r["guest_id"] for r in _run(scratch, query="SELECT id, guest_id FROM bookings")}
    assert len(guests) == 3, guests

    ali, mona, sara = guests
    assert ali["full_name"] == "Ali Visitor" and ali["email"] == "ali@example.org"
    assert ali["phone"] == "+20 100 123 4567" and ali["user_id"] is None
    assert links[1] == links[2] == links[3] == ali["id"]

    assert mona["full_name"] == "Mona" and links[4] == mona["id"]

    assert sara["user_id"] == 2 and sara["full_name"] == "Sara Student"
    assert sara["phone"] == "01012345678" and sara["university_id"] == "2020-001"
    assert sara["national_id"] == "29801011234567"
    assert links[5] == links[6] == links[7] == sara["id"]

    # Legacy text is left alone, and the downgrade keeps old code readable.
    command.downgrade(alembic_config(scratch), BEFORE_GUESTS)
    srs = {r["id"]: r["special_requests"] for r in _run(scratch, query="SELECT id, special_requests FROM bookings")}
    assert srs[1] == "Manual booking for guest: Ali Visitor|ali@example.org|"


# ── Matching ──────────────────────────────────────────────────────────────────

async def test_find_or_create_matches_email_then_phone_then_account(db_session: AsyncSession):
    repo = GuestRepository(db_session)
    a = await repo.find_or_create(full_name="Ali", email="Ali@Example.org ")
    same_email = await repo.find_or_create(full_name="Ali Hassan", email="ali@example.org", phone="010 1234-5678")
    assert same_email.id == a.id
    assert a.full_name == "Ali Hassan" and a.phone == "010 1234-5678"

    same_phone = await repo.find_or_create(full_name="A. Hassan", phone="(010)12345678")
    assert same_phone.id == a.id

    other = await repo.find_or_create(full_name="Mona")
    assert other.id != a.id

    user = await make_user(db_session)
    linked = await repo.find_or_create(full_name=user.full_name, email=user.email, user_id=user.id)
    again = await repo.find_or_create(full_name="New Name", email="changed@example.org", user_id=user.id)
    assert again.id == linked.id and again.email == "changed@example.org"


async def test_blank_values_never_erase_a_profile(db_session: AsyncSession):
    repo = GuestRepository(db_session)
    g = await repo.find_or_create(full_name="Ali", email="ali@example.org", national_id="29801011234567")
    await repo.find_or_create(full_name="Ali", email="ali@example.org", national_id="  ", phone="")
    assert g.national_id == "29801011234567" and g.phone is None


# ── Booking flows link a guest ────────────────────────────────────────────────

async def test_manual_booking_creates_and_reuses_guest(db_client, db_session, admin_headers):
    room = await make_room(db_session)
    body = {
        "guest_name": "Visiting Professor", "guest_email": "prof@example.org", "guest_phone": "+201000000000",
        "university_id": "STAFF-7", "national_id": "29801011234567", "room_id": room.id,
        "start_date": days_from_today(20).isoformat(), "end_date": days_from_today(23).isoformat(),
    }
    first = await db_client.post("/api/admin/bookings/manual", json=body, headers=admin_headers)
    assert first.status_code == 201, first.text
    data = first.json()
    assert data["guest_id"] and data["guest_name"] == "Visiting Professor"
    assert data["university_id"] == "STAFF-7"
    assert data["national_id_masked"] == "•••• 4567"
    assert "29801011234567" not in first.text

    booking = (await db_session.execute(select(Booking).where(Booking.id == data["id"]))).scalar_one()
    assert booking.special_requests is None  # no more pipe-encoded guest data
    assert booking.national_id == "29801011234567"

    body.update(guest_email="PROF@example.org", start_date=days_from_today(40).isoformat(),
                end_date=days_from_today(41).isoformat(), national_id=None)
    second = await db_client.post("/api/admin/bookings/manual", json=body, headers=admin_headers)
    assert second.json()["guest_id"] == data["guest_id"]


async def test_editing_a_booking_updates_its_guest_profile(db_client, db_session, admin_headers, admin_user):
    room = await make_room(db_session)
    legacy = await make_booking(
        db_session, user=admin_user, room=room, total_price=0,
        special_requests="Manual booking for guest: Old Name|old@example.org|0100",
    )
    resp = await db_client.patch(f"/api/admin/bookings/{legacy.id}", headers=admin_headers,
                                 json={"guest_phone": "0111", "national_id": "1234"})
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["guest_id"] is not None
    assert (data["guest_name"], data["guest_email"], data["guest_phone"]) == ("Old Name", "old@example.org", "0111")
    assert data["national_id_masked"] == "••••"

    resp = await db_client.patch(f"/api/admin/bookings/{legacy.id}", headers=admin_headers,
                                 json={"guest_name": "New Name"})
    assert resp.json()["guest_name"] == "New Name" and resp.json()["guest_id"] == data["guest_id"]


async def test_guest_site_booking_links_the_account_guest(db_client, db_session):
    user = await make_user(db_session, full_name="Sara Student")
    room = await make_room(db_session)
    body = {"room_id": room.id, "start_date": days_from_today(50).isoformat(),
            "end_date": days_from_today(52).isoformat(), "phone_number": "01012345678",
            "university_id": "2020-001", "national_id": "29801011234567"}
    resp = await db_client.post("/api/v1/bookings/", json=body, headers=auth_headers_for(user))
    assert resp.status_code == 201, resp.text

    booking = (await db_session.execute(select(Booking).where(Booking.id == resp.json()["id"]))).scalar_one()
    guest = (await db_session.execute(select(Guest).where(Guest.id == booking.guest_id))).scalar_one()
    assert (guest.user_id, guest.full_name, guest.email) == (user.id, "Sara Student", user.email)
    assert guest.phone == "01012345678" and guest.national_id == "29801011234567"

    body.update(start_date=days_from_today(60).isoformat(), end_date=days_from_today(61).isoformat())
    again = await db_client.post("/api/v1/bookings/", json=body, headers=auth_headers_for(user))
    booking2 = (await db_session.execute(select(Booking).where(Booking.id == again.json()["id"]))).scalar_one()
    assert booking2.guest_id == guest.id


# ── Directory endpoints ───────────────────────────────────────────────────────

async def _guest_with_stays(session, admin_user, name, email, stays, price=500, **extra):
    room = await make_room(session, price_per_night=price)
    guest = Guest(full_name=name, email=email, **extra)
    session.add(guest)
    await session.flush()
    for i, (offset, status) in enumerate(stays):
        await make_booking(session, user=admin_user, room=room, check_in=days_from_today(offset),
                           nights=2, status=status, guest_id=guest.id, total_price=0 if i == 0 else None)
    return guest


async def test_guest_directory_stats_search_and_paging(db_client, db_session, admin_headers, admin_user):
    ali = await _guest_with_stays(db_session, admin_user, "Ali Zed", "ali@example.org",
                                  [(-30, "completed"), (5, "confirmed"), (9, "cancelled"), (12, "pending")],
                                  national_id="29801011234567", phone="+20 100 123 4567")
    await _guest_with_stays(db_session, admin_user, "Bea Young", "bea@example.org", [(-10, "completed")])
    await _guest_with_stays(db_session, admin_user, "Cy Xu", None, [])

    resp = await db_client.get("/api/admin/guests", headers=admin_headers, params={"sort": "name", "order": "asc"})
    assert resp.status_code == 200, resp.text
    page = resp.json()
    names = [g["full_name"] for g in page["items"]]
    assert names.index("Ali Zed") < names.index("Bea Young") < names.index("Cy Xu")
    assert page["totals"]["guests"] >= 3

    row = next(g for g in page["items"] if g["id"] == ali.id)
    # Counted: the completed + confirmed stays. Legacy price 0 falls back to nights × rate.
    assert (row["stays"], row["nights"], row["spent"]) == (2, 4, 2000.0)
    assert (row["confirmed"], row["pending"]) == (1, 1)
    assert row["last_visit"] == days_from_today(12).isoformat()
    assert row["national_id_masked"] == "•••• 4567" and "29801011234567" not in resp.text

    for q in ("zed", "ALI@EX", "1001234567", "29801011234567"):
        found = (await db_client.get("/api/admin/guests", headers=admin_headers, params={"q": q})).json()
        assert [g["id"] for g in found["items"]] == [ali.id], q
    partial = (await db_client.get("/api/admin/guests", headers=admin_headers, params={"q": "2980101"})).json()
    assert partial["total"] == 0  # national ID only matches exactly

    paged = (await db_client.get("/api/admin/guests", headers=admin_headers,
                                 params={"page_size": 1, "page": 2, "sort": "name", "order": "asc"})).json()
    assert paged["page"] == 2 and len(paged["items"]) == 1 and paged["total"] >= 3

    bad = await db_client.get("/api/admin/guests", headers=admin_headers, params={"sort": "email"})
    assert bad.status_code == 422


async def test_guest_detail_and_pii_reveal(db_client, db_session, admin_headers, admin_user):
    ali = await _guest_with_stays(db_session, admin_user, "Ali Zed", "ali@example.org",
                                  [(-30, "completed"), (5, "confirmed")], national_id="29801011234567",
                                  university_id="2020-001")
    detail = await db_client.get(f"/api/admin/guests/{ali.id}", headers=admin_headers)
    assert detail.status_code == 200, detail.text
    body = detail.json()
    assert body["stays"] == 2 and len(body["bookings"]) == 2
    assert body["bookings"][0]["start_date"] > body["bookings"][1]["start_date"]  # newest first
    assert all(b["guest_name"] == "Ali Zed" for b in body["bookings"])
    assert "29801011234567" not in detail.text

    pii = await db_client.post(f"/api/admin/guests/{ali.id}/reveal-pii", headers=admin_headers)
    assert pii.status_code == 200
    assert pii.json() == {"national_id": "29801011234567", "university_id": "2020-001"}

    for resp in (await db_client.get("/api/admin/guests/999999", headers=admin_headers),
                 await db_client.post("/api/admin/guests/999999/reveal-pii", headers=admin_headers)):
        assert resp.status_code == 404 and resp.json()["detail"]["error_code"] == "GUEST_NOT_FOUND"

    student = await make_user(db_session)
    denied = await db_client.post(f"/api/admin/guests/{ali.id}/reveal-pii", headers=auth_headers_for(student))
    assert denied.status_code == 403


async def test_bookings_list_reads_from_guest_profile(db_client, db_session, admin_headers, admin_user):
    guest = await _guest_with_stays(db_session, admin_user, "Profile Name", "p@example.org", [(70, "confirmed")])
    listed = (await db_client.get("/api/admin/bookings", headers=admin_headers)).json()
    row = next(b for b in listed if b["guest_id"] == guest.id)
    assert row["guest_name"] == "Profile Name" and row["guest_email"] == "p@example.org"


async def test_pii_reveal_is_audited(db_client, db_session, admin_headers, admin_user):
    from app.models.models import AuditLog
    guest = await _guest_with_stays(db_session, admin_user, "Logged", None, [], national_id="1234567")
    await db_client.post(f"/api/admin/guests/{guest.id}/reveal-pii", headers=admin_headers)
    entry = (await db_session.execute(
        select(AuditLog).where(AuditLog.action == "guest.reveal_pii", AuditLog.entity_id == guest.id)
    )).scalar_one()
    assert entry.user_id == admin_user.id and entry.entity == "guest"
    assert "1234567" not in str(entry.before) + str(entry.after)  # who looked, not the number
