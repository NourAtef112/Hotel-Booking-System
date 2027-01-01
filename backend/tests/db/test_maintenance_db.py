"""Maintenance tickets and the room blocks they make (roadmap item 21)."""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.clock import local_today
from app.models.models import AuditLog, RoomBlock
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def ctx(db_client, db_session):
    s = db_session
    users = {r: await make_user(s, role=r, full_name=r.title()) for r in ("front_desk", "maintenance", "manager", "housekeeping")}
    room = await make_room(s, room_number="M1")
    heads = {r: auth_headers_for(u) for r, u in users.items()}
    ids = {r: u.id for r, u in users.items()}

    async def call(method, path="", body=None, who="maintenance"):
        return await db_client.request(method, f"/api/admin/maintenance/tickets{path}", json=body, headers=heads[who])

    async def report(who="front_desk", **kw):
        r = await call("POST", "", {"room_id": room_id, "title": "AC not cooling", **kw}, who)
        assert r.status_code == 201, r.text
        return r.json()

    async def feed(who):
        r = await db_client.get("/api/admin/notifications", headers=heads[who])
        return [(i["title"], i["body"]) for i in r.json()["items"]]

    room_id = room.id
    return SimpleNamespace(s=s, call=call, report=report, feed=feed, ids=ids, room=room, room_id=room_id,
                           today=await local_today(s))


def code(r):
    return r.json()["detail"]["error_code"]


def dates(ctx, start, end):
    return {"start_date": str(ctx.today + timedelta(days=start)), "end_date": str(ctx.today + timedelta(days=end))}


async def blocks(ctx):
    return (await ctx.s.execute(select(RoomBlock).execution_options(populate_existing=True))).scalars().all()


async def test_from_report_to_fix(ctx):
    t = await ctx.report(priority="urgent", details=" Drips on the floor ")
    assert (t["room_number"], t["status"], t["details"], t["created_by_name"]) == ("M1", "open", "Drips on the floor", "Front_Desk")
    assert ("Urgent repair reported", "Room M1 · AC not cooling · by Front_Desk") in await ctx.feed("maintenance")
    assert await ctx.feed("front_desk") == []

    r = (await ctx.call("PATCH", f"/{t['id']}", {"assigned_to": ctx.ids["maintenance"]}, "manager")).json()
    assert r["assigned_to_name"] == "Maintenance"
    assert "Repair assigned to you" in [x[0] for x in await ctx.feed("maintenance")]

    r = (await ctx.call("PATCH", f"/{t['id']}", {"status": "in_progress"})).json()
    assert r["started_at"] and not r["completed_at"]
    r = (await ctx.call("PATCH", f"/{t['id']}", {"status": "done", "resolution": "New filter"})).json()
    assert (r["status"], r["resolution"], r["completed_by_name"]) == ("done", "New filter", "Maintenance")
    assert [x[0] for x in await ctx.feed("front_desk")] == ["Repair finished"]
    assert await ctx.feed("housekeeping") == []

    lists = [(await ctx.call("GET", f"?view={v}")).json() for v in ("open", "done")]
    assert [len(x["items"]) for x in lists] == [0, 1] and (lists[0]["open"], lists[0]["done"]) == (0, 1)
    assert {x["name"] for x in lists[0]["staff"]} == {"Maintenance", "Manager"}

    r = (await ctx.call("PATCH", f"/{t['id']}", {"status": "open"})).json()
    assert (r["completed_at"], r["completed_by_name"], r["started_at"]) == (None, None, None)
    logged = (await ctx.s.execute(select(AuditLog.action).where(AuditLog.entity == "ticket"))).scalars().all()
    assert logged == ["ticket.create"] + ["ticket.update"] * 4


async def test_starting_takes_the_ticket_and_no_change_is_not_logged(ctx):
    t = await ctx.report()
    r = (await ctx.call("PATCH", f"/{t['id']}", {"status": "in_progress"})).json()
    assert r["assigned_to"] == ctx.ids["maintenance"]
    await ctx.call("PATCH", f"/{t['id']}", {"status": "in_progress"})
    assert len((await ctx.s.execute(select(AuditLog).where(AuditLog.action == "ticket.update"))).all()) == 1


async def test_most_urgent_first(ctx):
    for p in ("low", "urgent", "normal", "high"):
        await ctx.report(priority=p)
    assert [t["priority"] for t in (await ctx.call("GET")).json()["items"]] == ["urgent", "high", "normal", "low"]
    assert (await ctx.call("GET", f"?room_id={ctx.room_id + 999}")).json()["open"] == 0


async def test_refusals(ctx):
    assert code(await ctx.call("POST", "", {"room_id": ctx.room_id, "title": "  "})) == "TITLE_REQUIRED"
    assert (await ctx.call("POST", "", {"room_id": 10**6, "title": "x"})).status_code == 404
    t = await ctx.report()
    assert code(await ctx.call("PATCH", f"/{t['id']}", {"assigned_to": ctx.ids["housekeeping"]})) == "INVALID_ASSIGNEE"
    assert (await ctx.call("PATCH", f"/{t['id']}", {"status": "done"}, "front_desk")).status_code == 403
    r = await ctx.call("POST", "", {"room_id": ctx.room_id, "title": "x", "block": dates(ctx, 0, 1)}, "front_desk")
    assert r.status_code == 403 and not await blocks(ctx)


async def test_a_running_block_ends_with_the_repair(ctx):
    t = await ctx.report("maintenance")
    r = (await ctx.call("POST", f"/{t['id']}/block", dates(ctx, 0, 5))).json()
    assert r["block"]["ended"] is False
    [b] = await blocks(ctx)
    assert b.reason == "AC not cooling" and b.id == r["block"]["id"]
    assert code(await ctx.call("POST", f"/{t['id']}/block", dates(ctx, 6, 8))) == "ALREADY_BLOCKED"
    b.start_date = ctx.today - timedelta(days=2)  # as if it began two days ago
    await ctx.s.flush()

    kept = (await ctx.call("PATCH", f"/{t['id']}", {"status": "done"})).json()
    assert kept["block"]["ended"] is False  # only when asked
    r = (await ctx.call("PATCH", f"/{t['id']}", {"open_room": True})).json()
    assert r["block"]["ended"] is True and r["block"]["end_date"] == str(ctx.today)
    assert code(await ctx.call("POST", f"/{t['id']}/block", dates(ctx, 1, 2))) == "TICKET_CLOSED"


async def test_a_block_from_today_on_is_dropped(ctx):
    t = await ctx.report("manager", block=dates(ctx, 0, 3))
    r = await ctx.call("PATCH", f"/{t['id']}", {"status": "done", "open_room": True})
    assert r.status_code == 200 and r.json()["block"] is None and not await blocks(ctx)


async def test_a_booked_room_cannot_be_closed(ctx):
    await make_booking(ctx.s, user=await make_user(ctx.s), room=ctx.room, check_in=ctx.today + timedelta(days=1))
    r = await ctx.call("POST", "", {"room_id": ctx.room_id, "title": "Leak", "block": dates(ctx, 0, 4)})
    assert code(r) == "ROOM_HAS_BOOKINGS"
    assert not await blocks(ctx)


async def test_removing_the_block_leaves_the_ticket(ctx, db_client):
    t = await ctx.report("maintenance", block=dates(ctx, 0, 3))
    h = auth_headers_for(SimpleNamespace(id=ctx.ids["maintenance"]))
    assert (await db_client.delete(f"/api/admin/room-blocks/{t['block']['id']}", headers=h)).status_code == 204
    assert (await ctx.call("GET")).json()["items"][0]["block"] is None
