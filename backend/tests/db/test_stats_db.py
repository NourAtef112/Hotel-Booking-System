"""Bookings list, prices and dashboard figures (roadmap item 3) against a real database."""

from __future__ import annotations

import asyncio
import random
from collections import defaultdict
from datetime import date, timedelta

from alembic import command
from sqlalchemy import text
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.clock import local_today
from app.models.models import Booking, Guest
from tests.db.conftest import alembic_config, recreate_and_migrate
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user

STAYS = {"confirmed", "checked_in", "checked_out", "completed"}
STATUSES = ["pending", "confirmed", "checked_out", "completed", "cancelled", "rejected", "no_show"]
TYPES = ["single", "double", "suite", "vip_suite"]


async def _seed(session, user, *, rooms=20, per_room=30) -> tuple[list[dict], date]:
    """600 bookings over ~2 years with uneven prices; the last two rooms are deleted ones."""
    rng = random.Random(7)
    origin = date(2024, 11, 20)
    out = []
    for i in range(rooms):
        room = await make_room(session, room_type=TYPES[i % 4], price_per_night=300 + 50 * i, is_active=i < rooms - 2)
        day = origin
        for _ in range(per_room):
            day += timedelta(days=rng.randint(0, 20))
            nights = rng.randint(1, 9)
            row = {"room_id": room.id, "type": room.room_type, "active": room.is_active, "check_in": day,
                   "check_out": day + timedelta(days=nights), "status": rng.choice(STATUSES),
                   "price": round(rng.uniform(100, 9000), 2)}
            session.add(Booking(user_id=user.id, room_id=room.id, check_in=day, check_out=row["check_out"],
                                status=row["status"], total_price=row["price"]))
            out.append(row)
            day = row["check_out"]
    await session.flush()
    return out, origin


def _by_night(rows, start, end):
    """The slow, obvious way: walk every night of every stay."""
    nights, taken, revenue = 0, set(), 0.0
    months, types = defaultdict(float), defaultdict(float)
    for r in rows:
        if r["status"] not in STAYS:
            continue
        length = (r["check_out"] - r["check_in"]).days
        for n in range(length):
            night = r["check_in"] + timedelta(days=n)
            if start <= night < end:
                nights += 1
                if r["active"]:
                    taken.add((r["room_id"], night))
                revenue += r["price"] / length
                months[night.strftime("%Y-%m")] += r["price"] / length
                types[r["type"]] += r["price"] / length
    return nights, len(taken), revenue, months, types


async def test_figures_match_a_night_by_night_count(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    headers = auth_headers_for(manager)
    rows, _ = await _seed(db_session, manager)
    assert len(rows) >= 500

    # A period that cuts through stays at both ends.
    start, end = date(2025, 1, 10), date(2025, 7, 5)
    params = {"date_from": start.isoformat(), "date_to": end.isoformat()}
    nights, taken, revenue, months, types = _by_night(rows, start, end)
    got = (await db_client.get("/api/admin/stats/overview", headers=headers, params=params)).json()

    available = 18 * (end - start).days  # two of the twenty rooms are deleted
    assert (got["rooms"], got["available_nights"]) == (18, available)
    assert (got["sold_nights"], got["occupied_nights"]) == (nights, taken)
    assert got["occupancy"] == round(100 * taken / available, 1)
    assert abs(got["revenue"] - revenue) < 0.05
    assert abs(got["adr"] - revenue / nights) < 0.01 and abs(got["revpar"] - revenue / available) < 0.01
    assert got["counts"] == {s: n for s in STATUSES if (n := sum(r["status"] == s for r in rows))}
    assert abs(got["confirmed_revenue"] - sum(r["price"] for r in rows if r["status"] in STAYS)) < 0.05
    assert abs(got["pending_revenue"] - sum(r["price"] for r in rows if r["status"] == "pending")) < 0.05

    series = (await db_client.get("/api/admin/stats/revenue", headers=headers, params=params)).json()
    assert [p["period"] for p in series["points"]] == [
        "2025-01-10", "2025-02-01", "2025-03-01", "2025-04-01", "2025-05-01", "2025-06-01", "2025-07-01"]
    for p in series["points"]:
        assert abs(p["revenue"] - months[p["period"][:7]]) < 0.05, p
        arrivals = sum(r["status"] in STAYS and start <= r["check_in"] < end
                       and r["check_in"].strftime("%Y-%m") == p["period"][:7] for r in rows)
        assert p["arrivals"] == arrivals, p
    assert {t["type"]: t["revenue"] for t in series["by_type"]}.keys() == types.keys()
    for t in series["by_type"]:
        assert abs(t["revenue"] - types[t["type"]]) < 0.05

    daily = (await db_client.get("/api/admin/stats/revenue", headers=headers,
                                 params={**params, "granularity": "day"})).json()
    assert len(daily["points"]) == (end - start).days
    assert abs(sum(p["revenue"] for p in daily["points"]) - revenue) < 1  # a cent of rounding per day


async def test_figures_with_nothing_to_count_and_bad_periods(db_client, db_session):
    headers = auth_headers_for(await make_user(db_session, role="viewer"))
    empty = (await db_client.get("/api/admin/stats/overview", headers=headers)).json()
    first = (await local_today(db_session)).replace(day=1)
    assert empty["date_from"] == first.isoformat() and empty["date_to"][8:] == "01"
    assert (empty["occupancy"], empty["adr"], empty["revpar"], empty["counts"]) == (0, 0, 0, {})
    for params, code in (
        ({"date_from": "2025-02-01", "date_to": "2025-02-01"}, "INVALID_DATE_RANGE"),
        ({"date_from": "2025-02-01"}, "INVALID_DATE_RANGE"),
        ({"date_from": "2020-01-01", "date_to": "2025-01-01"}, "RANGE_TOO_LONG"),
    ):
        for path in ("overview", "revenue"):
            resp = await db_client.get(f"/api/admin/stats/{path}", headers=headers, params=params)
            assert resp.status_code == 422 and resp.json()["detail"]["error_code"] == code


# ── The list ──────────────────────────────────────────────────────────────────

async def test_every_booking_is_reachable_page_by_page(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    headers = auth_headers_for(manager)
    rows, _ = await _seed(db_session, manager)
    seen, page = [], 1
    while True:
        body = (await db_client.get("/api/admin/bookings", headers=headers,
                                    params={"page": page, "page_size": 200})).json()
        if not body["items"]:
            break
        assert body["total"] == len(rows) and sum(body["counts"].values()) == len(rows)
        seen += [b["id"] for b in body["items"]]
        page += 1
    assert len(seen) == len(set(seen)) == len(rows)
    assert seen == sorted(seen, reverse=True)  # newest first


async def test_filters_search_and_sort(db_client, db_session):
    staff = await make_user(db_session, role="manager", full_name="Nadia Desk", email="nadia@test.ejust.edu.eg")
    headers = auth_headers_for(staff)
    a, b = await make_room(db_session, room_number="A-101"), await make_room(db_session, room_number="B_202")
    ids = {}
    for key, name, room, offset, state in (
        ("omar", "Omar Zaki", a, 5, "pending"), ("aya", "Aya Nour", b, 10, "confirmed"), ("ben", "ben Hall", a, 20, "cancelled"),
    ):
        guest = Guest(full_name=name, email=f"{key}@example.org", phone="+20 100 555 1234" if key == "aya" else None)
        db_session.add(guest)
        await db_session.flush()
        ids[key] = (await make_booking(db_session, user=staff, room=room, check_in=days_from_today(offset),
                                       status=state, guest_id=guest.id)).id
    room_a = a.id

    async def find(**params):
        resp = await db_client.get("/api/admin/bookings", headers=headers, params=params)
        assert resp.status_code == 200, resp.text
        found = {v: k for k, v in ids.items()}
        return [found[i["id"]] for i in resp.json()["items"]]

    assert await find() == ["ben", "aya", "omar"]
    assert await find(status="pending") == ["omar"]
    assert await find(status=["pending", "confirmed"]) == ["aya", "omar"]
    assert await find(room_id=room_a) == ["ben", "omar"]
    assert await find(q="zaki") == ["omar"]
    assert await find(q="AYA@ex") == ["aya"]
    assert await find(q="100-555") == ["aya"]
    assert await find(q="b_2") == ["aya"]
    assert await find(q=f"#{ids['ben']}") == ["ben"]
    assert await find(q="%") == []
    assert await find(q="nadia") == []  # who typed it in isn't the guest
    day = lambda n: days_from_today(n).isoformat()  # noqa: E731
    assert await find(date_from=day(10)) == ["ben", "aya"]
    assert await find(date_to=day(10)) == ["aya", "omar"]
    assert await find(date_from=day(6), date_to=day(19)) == ["aya"]
    assert await find(sort="check_in", order="asc") == ["omar", "aya", "ben"]
    assert await find(sort="guest", order="asc") == ["aya", "ben", "omar"]
    assert (await db_client.get("/api/admin/bookings", headers=headers, params={"status": "occupied"})).status_code == 422


# ── Prices ────────────────────────────────────────────────────────────────────

async def test_price_follows_the_stay(db_client, db_session):
    headers = auth_headers_for(await make_user(db_session, role="manager"))
    room, other = await make_room(db_session, price_per_night=400), await make_room(db_session, price_per_night=650.5)
    room_id, other_id = room.id, other.id

    created = await db_client.post("/api/admin/bookings/manual", headers=headers, json={
        "guest_name": "Priced", "room_id": room_id,
        "start_date": days_from_today(5).isoformat(), "end_date": days_from_today(8).isoformat()})
    assert created.status_code == 201 and created.json()["total_price"] == 1200
    url = f"/api/admin/bookings/{created.json()['id']}"

    async def patch(**body):
        resp = await db_client.patch(url, headers=headers, json=body)
        assert resp.status_code == 200, resp.text
        return resp.json()["total_price"]

    # A dearer room rate changes no existing booking, not even when its dates change.
    assert (await db_client.patch(f"/api/admin/rooms/{room_id}", headers=headers, json={"price_per_night": 999})).status_code == 200
    assert await patch(guest_name="Priced Again") == 1200
    assert await patch(end_date=days_from_today(10).isoformat()) == 2000
    assert await patch(room_id=other_id) == 3252.5


async def test_leaving_early_drops_the_unused_nights(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    headers = auth_headers_for(desk)
    today = await local_today(db_session)
    booking = await make_booking(db_session, user=desk, room=await make_room(db_session, price_per_night=500),
                                 check_in=today - timedelta(days=2), nights=5, status="checked_in")
    resp = await db_client.post(f"/api/admin/bookings/{booking.id}/check-out", json={"allow_unpaid": True}, headers=headers)
    assert resp.status_code == 200 and resp.json()["total_price"] == 1000


# ── Rooms ─────────────────────────────────────────────────────────────────────

async def test_room_activity_and_unavailable_rooms(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    headers = auth_headers_for(desk)
    today = await local_today(db_session)
    room, free = await make_room(db_session, price_per_night=100), await make_room(db_session)
    room_id, free_id = room.id, free.id
    for i in range(1, 8):
        await make_booking(db_session, user=desk, room=room, check_in=today - timedelta(days=10 * i), status="checked_out")
    now = (await make_booking(db_session, user=desk, room=room, check_in=today, status="checked_in")).id
    later = (await make_booking(db_session, user=desk, room=room, check_in=today + timedelta(days=5), status="pending")).id
    await make_booking(db_session, user=desk, room=room, check_in=today + timedelta(days=5), status="cancelled")

    got = (await db_client.get(f"/api/admin/rooms/{room_id}/activity", headers=headers)).json()
    assert (got["total"], got["revenue"], got["occupied_today"]) == (10, 1600, True)
    assert [b["id"] for b in got["upcoming"]] == [now, later]
    assert len(got["recent"]) == 5 and got["recent"][0]["status"] == "cancelled"
    assert (await db_client.get("/api/admin/rooms/999999/activity", headers=headers)).status_code == 404

    async def taken(a, b):
        return (await db_client.get("/api/admin/rooms/unavailable", headers=headers, params={
            "date_from": (today + timedelta(days=a)).isoformat(), "date_to": (today + timedelta(days=b)).isoformat()})).json()

    assert room_id in await taken(6, 9) and free_id not in await taken(6, 9)
    assert room_id not in await taken(7, 9)


def test_migration_prices_the_zero_bookings(migrated_db: str):
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_prices").render_as_string(hide_password=False)
    recreate_and_migrate(scratch, "f3a4b5c6d7e8")

    async def run(sql, fetch=False):
        engine = create_async_engine(scratch, poolclass=NullPool)
        async with engine.begin() as conn:
            result = await conn.execute(text(sql))
            rows = result.all() if fetch else None
        await engine.dispose()
        return rows

    asyncio.run(run("INSERT INTO users (id, email, full_name, role, is_active) VALUES (1, 's@test.eg', 'Staff', 'admin', true)"))
    asyncio.run(run("INSERT INTO rooms (id, room_number, room_type, price_per_night, status, is_active) "
                    "VALUES (1, '1', 'single', 450.50, 'available', true)"))
    asyncio.run(run("INSERT INTO bookings (id, user_id, room_id, check_in, check_out, status, total_price) VALUES "
                    "(1, 1, 1, '2030-01-01', '2030-01-04', 'confirmed', 0), (2, 1, 1, '2030-02-01', '2030-02-03', 'confirmed', 77)"))
    command.upgrade(alembic_config(scratch), "a4b5c6d7e8f9")
    rows = asyncio.run(run("SELECT id, total_price FROM bookings ORDER BY id", fetch=True))
    assert [(i, float(p)) for i, p in rows] == [(1, 1351.5), (2, 77.0)]
