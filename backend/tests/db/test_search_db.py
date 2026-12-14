"""Global search (roadmap item 12)."""

from __future__ import annotations

import pytest

from app.models.models import Guest
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


async def _search(client, headers, q):
    resp = await client.get("/api/admin/search", headers=headers, params={"q": q})
    assert resp.status_code == 200, resp.text
    return resp.json()


@pytest.fixture
async def data(db_session):
    """Two rooms, a guest with a profile and two bookings, and staff accounts."""
    guest_user = await make_user(db_session, full_name="Account Owner", email="owner@example.org")
    room = await make_room(db_session, room_number="S201")
    other = await make_room(db_session, room_number="S202")
    g = Guest(full_name="Mona Zaki", email="mona@example.org", phone="+20 100 555 7788", national_id="29801011234567",
              university_id="EJ-4411")
    db_session.add(g)
    await db_session.flush()
    b1 = await make_booking(db_session, user=guest_user, room=room, guest_id=g.id)
    b2 = await make_booking(db_session, user=guest_user, room=other, nights=1)
    roles = {r: await make_user(db_session, role=r, full_name=f"Search {r}") for r in
             ("manager", "front_desk", "housekeeping", "viewer")}
    return {"guest_id": g.id, "b1": b1.id, "b2": b2.id, "room": room.id,
            "h": {r: auth_headers_for(u) for r, u in roles.items()},
            "student": auth_headers_for(guest_user)}


async def test_booking_by_id_name_phone_and_room(db_client, data):
    h = data["h"]["front_desk"]
    assert (await _search(db_client, h, f"#{data['b1']}"))["bookings"][0]["id"] == data["b1"]
    assert (await _search(db_client, h, str(data["b2"])))["bookings"][0]["id"] == data["b2"]

    by_name = await _search(db_client, h, "mona z")
    assert [b["id"] for b in by_name["bookings"]] == [data["b1"]]
    assert by_name["bookings"][0]["guest_name"] == "Mona Zaki" and by_name["bookings"][0]["room_number"] == "S201"

    by_phone = await _search(db_client, h, "5557788")   # digits only, spaces ignored
    assert data["b1"] in [b["id"] for b in by_phone["bookings"]]

    by_room = await _search(db_client, h, "s20")
    assert {data["b1"], data["b2"]} <= {b["id"] for b in by_room["bookings"]}
    assert [r["room_number"] for r in by_room["rooms"]][:2] == ["S201", "S202"]


async def test_guests_and_pii(db_client, data):
    mgr, desk = data["h"]["manager"], data["h"]["front_desk"]
    assert [g["id"] for g in (await _search(db_client, desk, "EJ-44"))["guests"]] == [data["guest_id"]]
    # An exact national ID finds the guest only for roles that may see ID numbers, and is never echoed.
    hit = await _search(db_client, mgr, "29801011234567")
    assert [g["id"] for g in hit["guests"]] == [data["guest_id"]]
    assert "29801011234567" not in str(hit["guests"])
    assert (await _search(db_client, desk, "29801011234567"))["guests"] == []


async def test_groups_follow_permissions(db_client, data):
    maid = await _search(db_client, data["h"]["housekeeping"], "Search")
    assert maid["guests"] == [] and maid["staff"] == []          # no guests.view / staff.manage
    mgr = await _search(db_client, data["h"]["manager"], "Search")
    assert {s["role"] for s in mgr["staff"]} >= {"front_desk", "housekeeping"}
    assert all(s["role"] != "guest" for s in (await _search(db_client, data["h"]["manager"], "Account"))["staff"])
    assert (await db_client.get("/api/admin/search", params={"q": "mona"}, headers=data["student"])).status_code == 403


async def test_short_and_wildcard_queries(db_client, data):
    h = data["h"]["front_desk"]
    assert (await _search(db_client, h, "m")) == {"q": "m", "bookings": [], "guests": [], "rooms": [], "staff": []}
    # % and _ are literal characters, not wildcards.
    pct = await _search(db_client, h, "%%")
    assert pct["bookings"] == [] and pct["guests"] == [] and pct["rooms"] == []
