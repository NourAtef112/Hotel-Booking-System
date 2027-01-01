"""Night audit: check a day, close it, keep its figures (roadmap item 20)."""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.clock import local_today
from app.models.models import AuditLog, FolioCharge, NightAudit, Payment
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def ctx(db_client, db_session):
    s = db_session
    desk = await make_user(s, role="front_desk", full_name="Desk")
    boss = await make_user(s, role="manager", full_name="Boss")
    guest = await make_user(s, full_name="Ali")
    today = await local_today(s)
    heads = {"desk": auth_headers_for(desk), "boss": auth_headers_for(boss)}

    async def book(status, start, end, price=500, **kw):
        room = await make_room(s, price_per_night=price)
        return await make_booking(s, user=guest, room=room, status=status, check_in=today + timedelta(days=start),
                                  check_out=today + timedelta(days=end), **kw)

    async def call(method, path="", body=None, who="desk"):
        return await db_client.request(method, f"/api/admin/night-audit{path}", json=body, headers=heads[who])

    async def close(offset=0, who="desk", **kw):
        return await call("POST", "/close", {"day": str(today + timedelta(days=offset)), **kw}, who)

    return SimpleNamespace(s=s, client=db_client, heads=heads, today=today, book=book, call=call, close=close)


def code(r):
    return r.json()["detail"]["error_code"]


async def test_open_ends_stop_the_day(ctx):
    late = await ctx.book("confirmed", -1, 2)
    asked = await ctx.book("pending", 0, 2)
    stays = await ctx.book("checked_in", -3, 0)
    await ctx.book("confirmed", 1, 2)     # tomorrow
    await ctx.book("checked_in", -1, 1)   # leaves tomorrow
    await ctx.book("cancelled", 0, 1)
    d = (await ctx.call("GET")).json()
    assert d["day"] == str(ctx.today) and not d["closed"] and d["last_closed"] is None
    assert [[b["id"] for b in d[k]] for k in ("not_arrived", "unanswered", "not_left")] == [[late.id], [asked.id], [stays.id]]
    assert d["not_left"][0]["guest_name"] == "Ali"
    r = await ctx.close()
    assert code(r) == "DAY_NOT_READY" and "3 bookings" in r.text

    # The day before only had the one who never came.
    d = (await ctx.call("GET", f"?date={ctx.today - timedelta(days=1)}")).json()
    assert [len(d[k]) for k in ("not_arrived", "unanswered", "not_left")] == [1, 0, 0]


async def test_the_figures_of_a_day(ctx):
    a = await ctx.book("checked_in", 0, 2, price=400)
    left = await ctx.book("checked_out", -2, 0, price=300)
    await ctx.book("no_show", 0, 1)
    ctx.s.add_all([FolioCharge(booking_id=left.id, description="Laundry", amount=50),
                   Payment(booking_id=left.id, method="cash", amount=600),
                   Payment(booking_id=a.id, method="bank_transfer", amount=100, reference="T1")])
    await ctx.s.flush()
    first = (await ctx.s.execute(select(Payment).where(Payment.method == "cash"))).scalar_one()
    ctx.s.add(Payment(booking_id=left.id, method="cash", amount=20, kind="refund", refund_of=first.id))
    await ctx.s.flush()
    d = (await ctx.call("GET")).json()
    f = d["figures"]
    assert (f["arrivals"], f["departures"], f["no_shows"], f["occupied"], f["rooms"]) == (1, 1, 1, 1, 3)
    assert (f["revenue"], f["occupancy"]) == (400, 33.3)
    assert f["money"] == [{"method": "cash", "payments": 1, "taken": 600, "refunded": 20},
                          {"method": "bank_transfer", "payments": 1, "taken": 100, "refunded": 0}]
    assert [(b["id"], b["owes"]) for b in d["left_owing"]] == [(left.id, 70)]
    assert (f["left_owing"], f["left_owing_amount"]) == (1, 70)


async def test_a_closed_day_keeps_its_figures(ctx):
    b = await ctx.book("checked_in", 0, 2, price=400)
    r = await ctx.close(note="  Quiet night ")
    assert r.status_code == 201, r.text
    assert (r.json()["note"], r.json()["closed_by_name"], r.json()["figures"]["revenue"]) == ("Quiet night", "Desk", 400)
    b.total_price = 2000
    await ctx.s.flush()
    days = (await ctx.call("GET", "/days")).json()
    assert days["total"] == 1 and days["items"][0]["figures"]["revenue"] == 400
    assert (await ctx.call("GET")).json()["closed"] is True
    log = (await ctx.s.execute(select(AuditLog).where(AuditLog.action == "night_audit.close"))).scalar_one()
    assert log.after == {"date": str(ctx.today), "notes": "Quiet night"}
    feed = (await ctx.client.get("/api/admin/notifications", headers=ctx.heads["boss"])).json()["items"]
    assert feed[0]["title"] == "Day closed" and "Quiet night" in feed[0]["body"]


async def test_days_close_in_order(ctx):
    assert code(await ctx.close(1)) == "INVALID_DATE"
    assert (await ctx.close(-3)).status_code == 201
    assert code(await ctx.close(-3)) == code(await ctx.close(-5)) == "ALREADY_CLOSED"
    r = await ctx.close(-1)
    assert code(r) == "DAY_SKIPPED"
    assert (await ctx.call("GET")).json()["day"] == str(ctx.today - timedelta(days=2))
    for n in (-2, -1, 0):
        assert (await ctx.close(n)).status_code == 201


async def test_a_manager_opens_the_last_day_again(ctx):
    for n in (-1, 0):
        await ctx.close(n)
    assert (await ctx.call("DELETE", f"/{ctx.today}")).status_code == 403
    assert code(await ctx.call("DELETE", f"/{ctx.today - timedelta(days=1)}", who="boss")) == "NOT_THE_LAST_DAY"
    assert (await ctx.call("DELETE", f"/{ctx.today}", who="boss")).status_code == 204
    assert code(await ctx.call("DELETE", f"/{ctx.today}", who="boss")) == "DAY_NOT_CLOSED"
    assert len((await ctx.s.execute(select(NightAudit))).all()) == 1
    assert (await ctx.close()).status_code == 201
