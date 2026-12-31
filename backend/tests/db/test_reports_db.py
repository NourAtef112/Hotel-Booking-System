"""Management reports (roadmap item 13) against a real database."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

import pytest

from app.core.clock import local_today
from app.models.models import RoomBlock
from app.services.reports import previous_period
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user
from tests.db.test_stats_db import STAYS, _by_night, _seed

SUMMARY, DAILY = "/api/admin/reports/summary", "/api/admin/reports/daily"


@pytest.mark.parametrize("start, end, before", [
    ("2025-03-01", "2025-04-01", ("2025-02-01", "2025-03-01")),  # 31 days against February's 28
    ("2025-01-01", "2025-03-01", ("2024-11-01", "2025-01-01")),
    ("2025-01-01", "2026-01-01", ("2024-01-01", "2025-01-01")),
    ("2025-03-05", "2025-03-15", ("2025-02-23", "2025-03-05")),
    ("2025-03-01", "2025-03-11", ("2025-02-19", "2025-03-01")),
])
def test_previous_period(start, end, before):
    got = previous_period(date.fromisoformat(start), date.fromisoformat(end))
    assert tuple(d.isoformat() for d in got) == before


async def test_summary_matches_a_night_by_night_count(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    headers = auth_headers_for(manager)
    rows, _ = await _seed(db_session, manager)
    start, end = date(2025, 1, 10), date(2025, 7, 5)
    got = (await db_client.get(SUMMARY, headers=headers,
                               params={"date_from": start.isoformat(), "date_to": end.isoformat()})).json()

    def check(figures, a, z):
        nights, taken, revenue, _, _ = _by_night(rows, a, z)
        due = [r for r in rows if a <= r["check_in"] < z]
        stays = [r for r in due if r["status"] in STAYS]
        cancelled = sum(r["status"] == "cancelled" for r in due)
        no_shows = sum(r["status"] == "no_show" for r in due)
        decided = len(stays) + cancelled + no_shows
        assert (figures["date_from"], figures["date_to"]) == (a.isoformat(), z.isoformat())
        assert (figures["sold_nights"], figures["occupied_nights"]) == (nights, taken)
        assert abs(figures["revenue"] - revenue) < 0.05
        assert (figures["arrivals"], figures["cancelled"], figures["no_shows"]) == (len(stays), cancelled, no_shows)
        assert figures["average_stay"] == pytest.approx(
            sum((r["check_out"] - r["check_in"]).days for r in stays) / len(stays), abs=0.051)
        assert figures["cancellation_rate"] == pytest.approx(100 * cancelled / decided, abs=0.051)
        assert figures["no_show_rate"] == pytest.approx(100 * no_shows / decided, abs=0.051)
        return nights, taken, revenue

    nights, taken, revenue = check(got["current"], start, end)
    check(got["previous"], start - (end - start), start)

    assert got["granularity"] == "month"
    assert [p["period"] for p in got["points"]] == [
        "2025-01-10", "2025-02-01", "2025-03-01", "2025-04-01", "2025-05-01", "2025-06-01", "2025-07-01"]
    for p, until in zip(got["points"], [q["period"] for q in got["points"][1:]] + [end.isoformat()]):
        a, z = date.fromisoformat(p["period"]), date.fromisoformat(until)
        _, occupied, money, _, _ = _by_night(rows, a, z)
        assert p["occupancy"] == pytest.approx(100 * occupied / (18 * (z - a).days), abs=0.051)
        assert abs(p["revenue"] - money) < 0.05

    # The split by type adds up to the whole, and only open rooms count as available.
    types = got["by_type"]
    assert {t["type"]: t["rooms"] for t in types} == {"single": 5, "double": 5, "suite": 4, "vip_suite": 4}
    assert sum(t["sold_nights"] for t in types) == nights and sum(t["occupied_nights"] for t in types) == taken
    assert abs(sum(t["revenue"] for t in types) - revenue) < 0.05
    assert sum(t["available_nights"] for t in types) == got["current"]["available_nights"]
    for t in types:
        assert abs(t["revpar"] - t["revenue"] / t["available_nights"]) < 0.01


async def test_short_periods_are_drawn_day_by_day(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    rows, _ = await _seed(db_session, manager, rooms=4)
    got = (await db_client.get(SUMMARY, headers=auth_headers_for(manager),
                               params={"date_from": "2025-02-01", "date_to": "2025-03-01"})).json()
    assert got["granularity"] == "day" and len(got["points"]) == 28
    assert got["previous"]["date_from"] == "2025-01-01"
    for p in got["points"]:
        day = date.fromisoformat(p["period"])
        _, occupied, money, _, _ = _by_night(rows, day, day + timedelta(days=1))
        assert p["occupancy"] == pytest.approx(100 * occupied / 2, abs=0.051)
        assert abs(p["revenue"] - money) < 0.01


async def test_source_and_lead_time(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    guest = await make_user(db_session)
    room, other = await make_room(db_session), await make_room(db_session)
    made = datetime(2025, 2, 28, 22, 30, tzinfo=timezone.utc)  # already 1 March in Cairo
    common = {"created_at": made, "total_price": 300, "nights": 3}
    await make_booking(db_session, user=guest, created_by=guest.id, room=room, check_in=date(2025, 3, 5), **common)
    # Entered by staff on a guest's account; and an old one from before created_by existed.
    await make_booking(db_session, user=guest, created_by=desk.id, room=room, check_in=date(2025, 3, 11), **common)
    await make_booking(db_session, user=desk, room=other, check_in=date(2025, 3, 30), **common)
    got = (await db_client.get(SUMMARY, headers=auth_headers_for(await make_user(db_session, role="viewer")),
                               params={"date_from": "2025-03-01", "date_to": "2025-04-01"})).json()
    assert got["by_source"] == [
        {"source": "website", "stays": 1, "nights": 3, "revenue": 300},
        {"source": "staff", "stays": 2, "nights": 5, "revenue": 500},  # one night falls in April
    ]
    assert got["current"]["lead_time"] == round((4 + 10 + 29) / 3, 1)


async def test_daily_report(db_client, db_session):
    manager = await make_user(db_session, role="manager")
    headers = auth_headers_for(manager)
    today = await local_today(db_session)
    rooms = [await make_room(db_session, room_number=f"D{i}") for i in range(6)]
    await make_room(db_session, room_number="D9", is_active=False)

    async def book(i, start, nights, status, price):
        return await make_booking(db_session, user=manager, room=rooms[i], check_in=today + timedelta(days=start),
                                  nights=nights, status=status, total_price=price, created_by=manager.id)

    arriving = await book(0, 0, 2, "confirmed", 1000)
    in_house = await book(1, -1, 3, "checked_in", 900)
    left = await book(2, -2, 2, "checked_out", 800)
    missed = await book(3, 0, 1, "no_show", 500)
    await book(4, 0, 1, "pending", 700)
    cancelled = await book(5, 3, 1, "pending", 100)
    db_session.add(RoomBlock(room_id=rooms[2].id, start_date=today, end_date=today + timedelta(days=2), reason="Paint"))
    rooms[5].availability, rooms[5].availability_reason = "out_of_service", "No water"
    await db_session.flush()
    resp = await db_client.patch(f"/api/admin/bookings/{cancelled.id}/status", headers=headers, json={"status": "cancelled"})
    assert resp.status_code == 200, resp.text

    got = (await db_client.get(DAILY, headers=headers)).json()
    assert got["date"] == got["today"] == today.isoformat()
    ids = {k: [b["id"] for b in got[k]] for k in ("arrivals", "departures", "staying", "no_shows")}
    assert ids == {"arrivals": [arriving.id], "departures": [left.id],
                   "staying": [arriving.id, in_house.id], "no_shows": [missed.id]}
    assert got["arrivals"][0]["room_number"] == "D0"
    night = got["night"]
    assert (night["rooms"], night["occupied_nights"], night["revenue"], night["adr"]) == (6, 2, 800, 400)
    assert [(r["room_number"], r["reason"]) for r in got["out_of_order"]] == [("D2", "Paint"), ("D5", "No water")]
    assert got["vacant_rooms"] == 2  # six open rooms, two taken, two closed
    assert got["new_bookings"] == 6 and got["cancellations"] == 1
    assert got["month_to_date"]["date_from"] == today.replace(day=1).isoformat()

    # Tomorrow: the undated closure is only known for today, the block still runs.
    later = (await db_client.get(DAILY, headers=headers, params={"date": (today + timedelta(days=1)).isoformat()})).json()
    assert [r["room_number"] for r in later["out_of_order"]] == ["D2"]
    assert (later["new_bookings"], later["cancellations"]) == (0, 0)


async def test_empty_and_impossible_dates(db_client, db_session):
    headers = auth_headers_for(await make_user(db_session, role="viewer"))
    empty = (await db_client.get(SUMMARY, headers=headers)).json()
    assert (empty["current"]["occupancy"], empty["current"]["cancellation_rate"], empty["by_type"]) == (0, 0, [])
    assert (await db_client.get(DAILY, headers=headers)).json()["vacant_rooms"] == 0
    for path, params in (
        (SUMMARY, {"date_from": "2025-02-01", "date_to": "2025-02-01"}),
        (SUMMARY, {"date_from": "0001-01-01", "date_to": "0001-02-01"}),
        (DAILY, {"date": "9999-12-31"}),
    ):
        resp = await db_client.get(path, headers=headers, params=params)
        assert resp.status_code == 422 and resp.json()["detail"]["error_code"] == "INVALID_DATE_RANGE", path
