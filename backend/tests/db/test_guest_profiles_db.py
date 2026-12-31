"""Guest profiles: editing, flags, do-not-rent, duplicates and merging (roadmap item 15)."""

from __future__ import annotations

from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.clock import local_today
from app.models.models import AuditLog, Booking, Guest
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user


@pytest.fixture
async def ctx(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    manager = await make_user(db_session, role="manager")
    room = await make_room(db_session)

    async def guest(name="Ali Visitor", **kw):
        g = Guest(full_name=name, **kw)
        db_session.add(g)
        await db_session.flush()
        return g

    async def call(method, path, body=None, h=None):
        return await db_client.request(method, f"/api/admin/{path}", json=body, headers=h or auth_headers_for(desk))

    return SimpleNamespace(s=db_session, client=db_client, desk=desk, manager=manager, room=room, guest=guest, call=call,
                           boss=auth_headers_for(manager))


BAN = {"flags": ["do_not_rent"], "do_not_rent_reason": "Damaged the room"}


def code(r):
    return r.json()["detail"]["error_code"]


async def test_front_desk_edits_a_profile(ctx):
    g = await ctx.guest(phone="0100", notes="old")
    r = await ctx.call("PATCH", f"guests/{g.id}", {"full_name": " Ali Hassan ", "email": "ali@example.org", "phone": "",
                                                   "nationality": "Japan", "flags": ["faculty", "vip"]})
    assert r.status_code == 200, r.text
    d = r.json()
    assert (d["full_name"], d["email"], d["phone"], d["nationality"], d["notes"]) == ("Ali Hassan", "ali@example.org", None, "Japan", "old")
    assert d["flags"] == ["vip", "faculty"]
    entry = (await ctx.s.execute(select(AuditLog).where(AuditLog.action == "guest.update"))).scalar_one()
    assert (entry.entity, entry.entity_id, entry.user_id) == ("guest", g.id, ctx.desk.id)
    assert entry.after["flags"] == ["vip", "faculty"] and "notes" not in entry.after

    await ctx.call("PATCH", f"guests/{g.id}", {"national_id": "29801011234567"})
    logged = (await ctx.s.execute(select(AuditLog).where(AuditLog.action == "guest.update"))).scalars().all()
    assert len(logged) == 2 and "29801011234567" not in str([(e.before, e.after) for e in logged])


@pytest.mark.parametrize("body", [{"full_name": "  "}, {"email": "nope"}, {"flags": ["king"]}, {"notes": "x" * 5001}])
async def test_bad_edits(ctx, body):
    g = await ctx.guest()
    assert (await ctx.call("PATCH", f"guests/{g.id}", body)).status_code == 422


# ── Do not rent ───────────────────────────────────────────────────────────────

async def test_only_managers_change_do_not_rent(ctx):
    g = await ctx.guest()
    assert (await ctx.call("PATCH", f"guests/{g.id}", BAN)).status_code == 403
    assert code(await ctx.call("PATCH", f"guests/{g.id}", {"flags": ["do_not_rent"]}, ctx.boss)) == "REASON_REQUIRED"
    assert (await ctx.call("PATCH", f"guests/{g.id}", BAN, ctx.boss)).json()["do_not_rent_reason"] == "Damaged the room"

    # The desk may still edit the rest, but not lift the flag or reword the reason.
    assert (await ctx.call("PATCH", f"guests/{g.id}", {"notes": "called", "flags": ["do_not_rent", "vip"]})).status_code == 200
    for body in ({"flags": []}, {"do_not_rent_reason": "nothing"}):
        assert (await ctx.call("PATCH", f"guests/{g.id}", body)).status_code == 403
    cleared = (await ctx.call("PATCH", f"guests/{g.id}", {"flags": []}, ctx.boss)).json()
    assert cleared["flags"] == [] and cleared["do_not_rent_reason"] is None


async def test_do_not_rent_blocks_booking_confirming_and_check_in(ctx):
    g = await ctx.guest(email="ali@example.org", national_id="29801011234567")
    today = await local_today(ctx.s)
    pending = await make_booking(ctx.s, user=ctx.desk, room=ctx.room, status="pending", guest_id=g.id)
    due = await make_booking(ctx.s, user=ctx.desk, room=await make_room(ctx.s), check_in=today, guest_id=g.id)
    await ctx.call("PATCH", f"guests/{g.id}", BAN, ctx.boss)

    manual = {"guest_name": "Ali", "guest_email": "ALI@example.org", "room_id": ctx.room.id,
              "start_date": days_from_today(40).isoformat(), "end_date": days_from_today(42).isoformat()}
    under_new_mail = {**manual, "guest_email": "other@example.org", "national_id": " 29801011234567 "}
    for r in (await ctx.call("POST", "bookings/manual", manual), await ctx.call("POST", "bookings/manual", under_new_mail),
              await ctx.call("PATCH", f"bookings/{pending.id}/status", {"status": "confirmed"}),
              await ctx.client.patch(f"/api/v1/admin/bookings/{pending.id}", json={"status": "confirmed"}, headers=ctx.boss),
              await ctx.call("POST", f"bookings/{due.id}/check-in")):
        assert r.status_code == 409 and code(r) == "DO_NOT_RENT" and "Damaged the room" in r.text, r.text
    assert (await ctx.s.execute(select(Guest).where(Guest.email == "other@example.org"))).first() is None

    listed = (await ctx.call("GET", f"bookings/{due.id}")).json()
    assert listed["guest_flags"] == ["do_not_rent"]
    assert (await ctx.call("PATCH", f"bookings/{pending.id}/status", {"status": "rejected"})).status_code == 200

    await ctx.call("PATCH", f"guests/{g.id}", {"flags": []}, ctx.boss)
    assert (await ctx.call("POST", f"bookings/{due.id}/check-in")).status_code == 200


async def test_the_website_does_not_reveal_the_flag(ctx):
    user = await make_user(ctx.s)
    await ctx.guest(user_id=user.id, flags=["do_not_rent"], do_not_rent_reason="secret reason")
    r = await ctx.client.post("/api/v1/bookings/", headers=auth_headers_for(user), json={
        "room_id": ctx.room.id, "start_date": days_from_today(50).isoformat(), "end_date": days_from_today(51).isoformat(),
        "phone_number": "01012345678"})
    assert r.status_code == 201 and r.json()["status"] == "pending"
    assert "secret" not in r.text and "do_not_rent" not in r.text


# ── Duplicates and merging ────────────────────────────────────────────────────

async def test_duplicates_are_found_and_filtered(ctx):
    a = await ctx.guest("Ali  Visitor", phone="+20 100 123 4567", national_id="111")
    b = await ctx.guest("A. Visitor", phone="0100-123-4567", national_id="111")
    c = await ctx.guest("ali visitor", email="c@example.org")
    await ctx.guest("Mona", phone="0109999999")
    dup = (await ctx.call("GET", f"guests/{a.id}/duplicates")).json()
    assert [(d["id"], d["same"]) for d in dup] == [(b.id, ["phone", "national_id"]), (c.id, ["name"])]
    page = (await ctx.call("GET", "guests?show=duplicates")).json()
    assert {g["id"] for g in page["items"]} == {a.id, b.id} and page["total"] == 2   # a shared name alone isn't enough

    await ctx.call("PATCH", f"guests/{c.id}", {"flags": ["vip"]})
    assert [g["id"] for g in (await ctx.call("GET", "guests?show=vip&q=ali")).json()["items"]] == [c.id]
    assert (await ctx.call("GET", "guests?show=king")).status_code == 422


async def test_merge_moves_bookings_and_keeps_details(ctx):
    user = await make_user(ctx.s)
    keep = await ctx.guest(email="ali@example.org", notes="Likes tea", flags=["vip"])
    other = await ctx.guest("Ali V.", email="old@example.org", phone="0100", national_id="222", user_id=user.id,
                            notes="Allergic to dust", flags=["do_not_rent"], do_not_rent_reason="Unpaid bill")
    await make_booking(ctx.s, user=ctx.desk, room=ctx.room, guest_id=keep.id)
    moved = await make_booking(ctx.s, user=ctx.desk, room=ctx.room, check_in=days_from_today(20), status="no_show", guest_id=other.id)
    assert (await ctx.call("POST", f"guests/{keep.id}/merge", {"from_id": other.id})).status_code == 403

    r = await ctx.call("POST", f"guests/{keep.id}/merge", {"from_id": other.id}, ctx.boss)
    assert r.status_code == 200, r.text
    d = r.json()
    assert len(d["bookings"]) == 2 and (d["stays"], d["no_shows"]) == (1, 1)
    assert (d["full_name"], d["email"], d["phone"], d["national_id_masked"]) == ("Ali Visitor", "ali@example.org", "0100", "••••")
    assert d["flags"] == ["vip", "do_not_rent"] and d["do_not_rent_reason"] == "Unpaid bill"
    assert d["notes"] == "Likes tea\nAllergic to dust\nMerged profile: Ali V., old@example.org"

    assert (await ctx.call("GET", f"guests/{other.id}")).status_code == 404
    row = (await ctx.s.execute(select(Booking).where(Booking.id == moved.id).execution_options(populate_existing=True))).scalar_one()
    kept = (await ctx.s.execute(select(Guest).where(Guest.id == keep.id).execution_options(populate_existing=True))).scalar_one()
    assert row.guest_id == keep.id and kept.user_id == user.id
    entry = (await ctx.s.execute(select(AuditLog).where(AuditLog.action == "guest.merge"))).scalar_one()
    assert entry.after["merged_id"] == other.id and entry.after["full_name"] == "Ali V." and entry.after["national_id"] == "••••"


async def test_merge_rules(ctx):
    a, b = await ctx.guest(national_id="111111"), await ctx.guest(national_id="222222")
    path = f"guests/{a.id}/merge"
    assert code(await ctx.call("POST", path, {"from_id": a.id}, ctx.boss)) == "SAME_GUEST"
    assert code(await ctx.call("POST", path, {"from_id": 999999}, ctx.boss)) == "GUEST_NOT_FOUND"
    assert code(await ctx.call("POST", path, {"from_id": b.id}, ctx.boss)) == "DIFFERENT_IDS"
    r = await ctx.call("POST", path, {"from_id": b.id, "allow_different_ids": True}, ctx.boss)
    assert r.status_code == 200 and "222222" not in r.text

    u1, u2 = await make_user(ctx.s), await make_user(ctx.s)
    c, d = await ctx.guest(user_id=u1.id), await ctx.guest(user_id=u2.id)
    assert code(await ctx.call("POST", f"guests/{c.id}/merge", {"from_id": d.id}, ctx.boss)) == "BOTH_HAVE_ACCOUNTS"
