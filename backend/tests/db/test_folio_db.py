"""Folio: charges, payments, refunds, balance at check-out, Paymob callbacks (roadmap item 14)."""

from __future__ import annotations

import asyncio
import hashlib
import hmac
from datetime import timedelta
from types import SimpleNamespace

import httpx
import pytest
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.clock import local_today
from app.models.models import AuditLog, Booking, FolioCharge, Payment, User
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture
async def ctx(db_client, db_session):
    today = await local_today(db_session)
    desk = await make_user(db_session, role="front_desk", full_name="Desk Person")
    manager = await make_user(db_session, role="manager", full_name="Manager Person")
    room = await make_room(db_session, price_per_night=500)
    b = await make_booking(db_session, user=desk, room=room, check_in=today - timedelta(days=1), nights=4, status="checked_in")
    desk_h, manager_h = auth_headers_for(desk), auth_headers_for(manager)

    async def post(path, body, h=desk_h, booking=b.id):
        return await db_client.post(f"/api/admin/bookings/{booking}/{path}", json=body, headers=h)

    async def get(h=desk_h):
        return (await db_client.get(f"/api/admin/bookings/{b.id}/folio", headers=h)).json()

    return SimpleNamespace(b=b, room=room, desk=desk, manager=manager, desk_h=desk_h, manager_h=manager_h,
                           post=post, get=get, today=today, client=db_client, session=db_session)


def code(r):
    return r.json()["detail"]["error_code"]


async def test_balance_follows_charges_and_payments(ctx):
    f = await ctx.get()
    assert (f["room_charge"], f["nights"], f["paid"], f["balance"]) == (2000, 4, 0, 2000)
    assert f["balance_if_leaving_today"] == 500   # one of four nights so far

    await ctx.post("charges", {"description": " Laundry ", "amount": 120.50})
    r = await ctx.post("payments", {"amount": 1000, "method": "cash", "note": "deposit"})
    assert r.status_code == 201, r.text
    r = await ctx.post("payments", {"amount": "1120.50", "method": "bank_transfer", "reference": "TRX-9"})
    f = r.json()
    assert (f["total_charges"], f["paid"], f["balance"]) == (2120.5, 2120.5, 0)
    assert f["charges"][0]["description"] == "Laundry" and f["charges"][0]["created_by"] == "Desk Person"
    assert [(p["method"], p["amount"], p["refundable"]) for p in f["payments"]] == [("cash", 1000, 1000), ("bank_transfer", 1120.5, 1120.5)]

    assert code(await ctx.post("payments", {"amount": 1, "method": "cash"})) == "NOTHING_OWED"


@pytest.mark.parametrize("body", [
    {"amount": 0, "method": "cash"}, {"amount": -5, "method": "cash"}, {"amount": 1.234, "method": "cash"},
    {"amount": 10, "method": "cheque"}, {"amount": 10, "method": "bank_transfer"},
    {"amount": 10, "method": "paymob", "reference": "  "}, {"amount": "NaN", "method": "cash"},
])
async def test_bad_payments_are_refused(ctx, body):
    assert (await ctx.post("payments", body)).status_code == 422
    assert (await ctx.get())["payments"] == []


async def test_cannot_take_more_than_owed(ctx):
    r = await ctx.post("payments", {"amount": 2000.01, "method": "cash"})
    assert r.status_code == 422 and code(r) == "MORE_THAN_OWED" and "2,000.00" in r.text


async def test_refunds_are_for_managers_and_capped(ctx):
    pay = (await ctx.post("payments", {"amount": 800, "method": "cash"})).json()["payments"][0]
    path = f"payments/{pay['id']}/refund"
    body = {"amount": 300, "method": "cash", "reason": "Paid twice"}
    assert (await ctx.post(path, body)).status_code == 403

    f = (await ctx.post(path, body, ctx.manager_h)).json()
    assert (f["paid"], f["refunded"], f["balance"]) == (800, 300, 1500)
    assert f["payments"][0]["refundable"] == 500
    refund = f["payments"][1]
    assert (refund["kind"], refund["note"], refund["created_by"]) == ("refund", "Paid twice", "Manager Person")

    assert code(await ctx.post(path, {**body, "amount": 500.01}, ctx.manager_h)) == "MORE_THAN_PAID"
    assert (await ctx.post(path, {**body, "reason": " "}, ctx.manager_h)).status_code == 422
    # A refund can't itself be refunded, nor a payment through another booking.
    assert code(await ctx.post(f"payments/{refund['id']}/refund", body, ctx.manager_h)) == "PAYMENT_NOT_FOUND"
    other = await make_booking(ctx.session, user=ctx.desk, room=ctx.room)
    assert code(await ctx.post(path, body, ctx.manager_h, booking=other.id)) == "PAYMENT_NOT_FOUND"

    entry = (await ctx.session.execute(select(AuditLog).where(AuditLog.action == "payment.refund"))).scalar_one()
    assert (entry.user_id, entry.entity, entry.entity_id) == (ctx.manager.id, "booking", ctx.b.id)
    assert entry.after == {"amount": 300.0, "method": "cash", "refund_of": pay["id"], "reason": "Paid twice"}


async def test_removing_a_charge_keeps_it_on_record(ctx):
    line = (await ctx.post("charges", {"description": "Minibar", "amount": 90})).json()["charges"][0]
    path = f"charges/{line['id']}/void"
    assert (await ctx.post(path, {"reason": "Wrong room"})).status_code == 403
    f = (await ctx.post(path, {"reason": "Wrong room"}, ctx.manager_h)).json()
    assert f["balance"] == 2000 and len(f["charges"]) == 1
    assert (f["charges"][0]["void_reason"], f["charges"][0]["voided_by"]) == ("Wrong room", "Manager Person")
    assert code(await ctx.post(path, {"reason": "Wrong room"}, ctx.manager_h)) == "ALREADY_VOIDED"


async def test_sending_a_form_twice_counts_once(ctx):
    pay = {"amount": 500, "method": "cash", "request_id": "form-0001"}
    first, again = await ctx.post("payments", pay), await ctx.post("payments", pay)
    assert first.json() == again.json() and again.json()["paid"] == 500
    charge = {"description": "Taxi", "amount": 50, "request_id": "form-0002"}
    await ctx.post("charges", charge)
    assert len((await ctx.post("charges", charge)).json()["charges"]) == 1
    refund = {"amount": 100, "method": "cash", "reason": "Goodwill", "request_id": "form-0003"}
    path = f"payments/{first.json()['payments'][0]['id']}/refund"
    await ctx.post(path, refund, ctx.manager_h)
    assert (await ctx.post(path, refund, ctx.manager_h)).json()["refunded"] == 100
    other = await make_booking(ctx.session, user=ctx.desk, room=ctx.room)
    assert (await ctx.post("payments", pay, booking=other.id)).status_code == 409


# ── Check-out ─────────────────────────────────────────────────────────────────

async def test_check_out_asks_about_money_still_owed(ctx):
    # Leaving after 1 of 4 nights: only that night (500) is charged.
    r = await ctx.post("check-out", None)
    assert r.status_code == 409 and code(r) == "BALANCE_DUE" and "500.00 EGP for the 1 night stayed" in r.text
    await ctx.session.refresh(ctx.b)
    assert ctx.b.status == "checked_in" and ctx.b.total_price == 2000   # asking changed nothing

    await ctx.post("payments", {"amount": 500, "method": "cash"})
    assert (await ctx.post("check-out", None)).json()["status"] == "checked_out"
    f = await ctx.get()
    assert f["balance"] == 0 and f["balance_if_leaving_today"] is None


async def test_check_out_unpaid_when_confirmed(ctx):
    assert (await ctx.post("check-out", {"allow_unpaid": True})).status_code == 200
    f = await ctx.get()
    assert (f["room_charge"], f["balance"]) == (500, 500)
    assert (await ctx.post("payments", {"amount": 500, "method": "cash"})).status_code == 201   # paid later


async def test_paid_in_full_then_leaving_early_leaves_money_to_give_back(ctx):
    await ctx.post("payments", {"amount": 2000, "method": "cash"})
    assert (await ctx.post("check-out", None)).status_code == 200
    assert (await ctx.get())["balance"] == -1500


@pytest.mark.parametrize("status", ["cancelled", "rejected", "no_show"])
async def test_a_stay_that_never_happened_has_no_room_charge(ctx, status):
    await ctx.post("payments", {"amount": 700, "method": "cash"})
    ctx.b.status = status
    await ctx.session.flush()
    f = await ctx.get()
    assert (f["room_charge"], f["balance"]) == (0, -700)


# ── Paymob ────────────────────────────────────────────────────────────────────

async def _callback(session, booking_id, monkeypatch, sign=True, **change):
    from fastapi import FastAPI
    from app.api.v1 import payment_router as pr
    from app.core.database import get_db

    monkeypatch.setattr(pr.paymob_service, "_hmac", "k")
    monkeypatch.setattr(pr.paymob_service, "_int_id", "77")
    p = {"id": 4242, "pending": False, "amount_cents": 75050, "success": True, "is_auth": False, "is_capture": False,
         "is_standalone_payment": True, "is_voided": False, "is_refunded": False, "is_3d_secure": True,
         "order": {"id": 9, "merchant_order_id": f"ejust-booking-{booking_id}"}, "created_at": "2026-12-31T10:00:00",
         "currency": "EGP", **change}
    text = "".join(str(x) for x in (p["amount_cents"], p["created_at"], p["currency"], p["id"], 77, p["order"]["id"],
                                    str(p["pending"]).lower(), str(p["success"]).lower()))
    signature = hmac.new(b"k", text.encode(), hashlib.sha512).hexdigest() if sign else "0" * 128
    app = FastAPI()   # the router is only mounted when online payments are switched on
    app.include_router(pr.router)

    async def _db():
        yield session
    app.dependency_overrides[get_db] = _db
    async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
        return await c.post("/api/payments/webhook", params={"hmac": signature}, json=p)


async def test_paymob_payment_is_recorded_once(ctx, monkeypatch):
    for recorded in (True, False):
        r = await _callback(ctx.session, ctx.b.id, monkeypatch)
        assert r.status_code == 200 and r.json()["recorded"] is recorded
    f = await ctx.get()
    (p,) = f["payments"]
    assert (p["method"], p["amount"], p["reference"], p["created_by"]) == ("paymob", 750.5, "4242", None)
    assert f["balance"] == 1249.5

    feed = (await ctx.client.get("/api/admin/notifications", headers=ctx.desk_h)).json()
    assert [i["title"] for i in feed["items"]] == ["Online payment received"]
    # Typing the same transaction in by hand is refused.
    r = await ctx.post("payments", {"amount": 10, "method": "paymob", "reference": "4242"})
    assert r.status_code == 409 and code(r) == "REFERENCE_USED"


@pytest.mark.parametrize("change", [
    {"success": False}, {"pending": True}, {"is_voided": True}, {"is_refunded": True}, {"currency": "USD"},
    {"order": {"id": 9, "merchant_order_id": "ejust-booking-999999"}}, {"order": {"id": 9}},
])
async def test_other_callbacks_record_nothing(ctx, monkeypatch, change):
    assert (await _callback(ctx.session, ctx.b.id, monkeypatch, **change)).status_code == 200
    assert (await ctx.get())["payments"] == []


async def test_unsigned_callback_is_rejected(ctx, monkeypatch):
    assert (await _callback(ctx.session, ctx.b.id, monkeypatch, sign=False)).status_code == 400
    assert (await ctx.get())["payments"] == []


async def test_desk_payments_do_not_ring_the_bell(ctx):
    await ctx.post("payments", {"amount": 10, "method": "cash"})
    feed = (await ctx.client.get("/api/admin/notifications", headers=ctx.manager_h)).json()
    assert feed["items"] == []


# ── Two people at once (real, separate transactions) ──────────────────────────

async def test_two_desks_cannot_both_take_the_last_payment(migrated_db):
    from app.core.database import get_db
    from app.main import app

    engine = create_async_engine(migrated_db)
    async with AsyncSession(engine, expire_on_commit=False) as s:
        desk = await make_user(s, role="front_desk", email="race-desk@test.ejust.edu.eg")
        room = await make_room(s, room_number="RACE-14", price_per_night=100)
        b = await make_booking(s, user=desk, room=room, nights=1)
        await s.commit()

    async def _db():
        async with AsyncSession(engine, expire_on_commit=False) as s:
            yield s

    old = app.dependency_overrides.copy()
    app.dependency_overrides[get_db] = _db
    try:
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://t") as c:
            answers = await asyncio.gather(*(
                c.post(f"/api/admin/bookings/{b.id}/payments", json={"amount": 100, "method": "cash"},
                       headers=auth_headers_for(desk)) for _ in range(4)))
        assert sorted(r.status_code for r in answers) == [201, 422, 422, 422]
        async with AsyncSession(engine) as s:
            assert (await s.execute(select(func.sum(Payment.amount)).where(Payment.booking_id == b.id))).scalar_one() == 100
    finally:
        app.dependency_overrides = old
        async with AsyncSession(engine) as s:
            for model, cond in ((Payment, Payment.booking_id == b.id), (FolioCharge, FolioCharge.booking_id == b.id),
                                (AuditLog, AuditLog.user_id == desk.id), (Booking, Booking.id == b.id)):
                await s.execute(model.__table__.delete().where(cond))
            await s.execute(type(room).__table__.delete().where(type(room).id == room.id))
            await s.execute(User.__table__.delete().where(User.id == desk.id))
            await s.commit()
        await engine.dispose()
