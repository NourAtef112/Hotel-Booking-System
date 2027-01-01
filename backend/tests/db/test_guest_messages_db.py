"""Writing to guests by e-mail and WhatsApp (roadmap item 19)."""

from __future__ import annotations

import smtplib
from types import SimpleNamespace

import pytest
from sqlalchemy import select

from app.core.config import settings
from app.models.models import AuditLog, Booking, Guest, GuestMessage
from app.services import guest_messages as gm
from app.services import mailer
from tests.db.factories import auth_headers_for, make_booking, make_room, make_user


@pytest.fixture(autouse=True)
def smtp(monkeypatch):
    """A mail server that keeps what it gets, instead of a real one."""
    box = SimpleNamespace(sent=[], error=None)

    class Server:
        def __init__(self, *a, **kw): pass
        def __enter__(self): return self
        def __exit__(self, *a): pass
        def starttls(self, **kw): pass
        def login(self, *a): pass
        def send_message(self, msg):
            if box.error:
                raise box.error
            box.sent.append(msg)

    monkeypatch.setattr(smtplib, "SMTP", Server)
    monkeypatch.setattr(settings, "SMTP_HOST", "mail.test")
    monkeypatch.setattr(settings, "SMTP_FROM", "Guest House <house@test.org>")
    monkeypatch.setattr(settings, "GUEST_EMAILS_AUTO", False)
    return box


@pytest.fixture
async def ctx(db_client, db_session, monkeypatch):
    s = db_session
    desk = await make_user(s, role="front_desk", full_name="Desk")
    g = Guest(full_name="Ali Visitor", email="ali@example.org", phone="01001234567")
    s.add(g)
    await s.flush()
    b = await make_booking(s, user=desk, room=await make_room(s, room_number="W7"), nights=2, status="pending", guest_id=g.id)
    h = auth_headers_for(desk)

    async def deliver_here(message_id):  # the background task uses its own connection; tests have one
        await gm.deliver(s, await s.get(GuestMessage, message_id))
    monkeypatch.setattr(gm, "_deliver_later", deliver_here)

    async def call(method, path="/messages", body=None):
        return await db_client.request(method, f"/api/admin/bookings/{b.id}{path}", json=body, headers=h)

    async def send(**kw):
        return await call("POST", body={"channel": "email", "subject": "Hi", "body": "Hello", **kw})
    return SimpleNamespace(s=s, b=b, g=g, call=call, send=send, client=db_client, h=h)


def code(r):
    return r.json()["detail"]["error_code"]


async def test_texts_follow_the_booking(ctx):
    d = (await ctx.call("GET")).json()
    assert (d["email_ready"], d["email"], d["whatsapp"], d["sent"]) == (True, "ali@example.org", "201001234567", [])
    assert [(t["kind"], t["language"]) for t in d["texts"]] == [("received", "en"), ("received", "ar")]
    en, ar = (t["body"] for t in d["texts"])
    assert "Dear Ali Visitor," in en and "Room: W7" in en and "Nights: 2" in en and "1,000.00 EGP" in en
    assert "الغرفة: W7" in ar and "{" not in en + ar


@pytest.mark.parametrize("status", [c for c in Booking.__table__.c.status.type.enums])
@pytest.mark.parametrize("language", ["en", "ar"])
async def test_every_status_has_whole_texts(ctx, status, language):
    booking = await gm.load(ctx.s, ctx.b.id)
    for kind in gm.OFFERED[status]:
        subject, body = gm.compose(booking, kind, language)
        assert subject and "{" not in subject + body


async def test_an_email_is_sent_and_kept(ctx, smtp):
    r = await ctx.send(kind="received", subject="Hi\r\nBcc: x@y.z", body=" Hello ")
    assert r.status_code == 201, r.text
    m = r.json()["message"]
    assert (m["status"], m["created_by_name"], m["body"], m["subject"]) == ("sent", "Desk", "Hello", "Hi Bcc: x@y.z")
    [mail] = smtp.sent
    assert (mail["To"], mail["Bcc"], mail.get_content().strip()) == ("ali@example.org", None, "Hello")
    assert [x["id"] for x in (await ctx.call("GET")).json()["sent"]] == [m["id"]]
    log = (await ctx.s.execute(select(AuditLog).where(AuditLog.action == "guest.message"))).scalar_one()
    assert log.after == {"channel": "email", "message": "received"} and log.entity_id == ctx.b.id


async def test_a_refused_email_says_so(ctx, smtp):
    smtp.error = smtplib.SMTPAuthenticationError(535, b"secret detail")
    m = (await ctx.send()).json()["message"]
    assert m["status"] == "failed" and "password" in m["error"] and "secret" not in m["error"]


async def test_whatsapp_gives_a_link(ctx, smtp):
    r = (await ctx.send(channel="whatsapp", body="أهلا & welcome")).json()
    assert r["link"].startswith("https://wa.me/201001234567?text=%D8") and "%26" in r["link"]
    assert (r["message"]["status"], r["message"]["kind"], smtp.sent) == ("opened", "custom", [])


async def test_refusals(ctx, monkeypatch):
    assert code(await ctx.send(body="  ")) == "MESSAGE_EMPTY"
    assert code(await ctx.send(subject=" ")) == "SUBJECT_REQUIRED"
    ctx.g.email = ctx.g.phone = None
    await ctx.s.flush()
    assert code(await ctx.send()) == "NO_EMAIL"
    assert code(await ctx.send(channel="whatsapp")) == "NO_PHONE"
    monkeypatch.setattr(settings, "SMTP_HOST", "")
    assert code(await ctx.send()) == "EMAIL_OFF"
    assert not mailer.ready()


@pytest.mark.parametrize("phone, number", [
    ("+20 100 123 4567", "201001234567"), ("0100 123 4567", "201001234567"), ("00201001234567", "201001234567"),
    ("+20 01001234567", "201001234567"), ("+81 90-1234-5678", "819012345678"), ("1234", None), (None, None), ("0312345678", None),
])
def test_whatsapp_numbers(phone, number):
    assert gm.whatsapp_number(phone) == number


async def test_automatic_emails(ctx, smtp, monkeypatch):
    await ctx.call("PATCH", "/status", {"status": "confirmed"})
    assert smtp.sent == []  # off by default

    monkeypatch.setattr(settings, "GUEST_EMAILS_AUTO", True)
    assert (await ctx.call("PATCH", "/status", {"status": "confirmed"})).status_code == 200
    assert smtp.sent == []  # nothing changed
    smtp.error = OSError("down")
    assert (await ctx.call("PATCH", "/status", {"status": "cancelled"})).json()["status"] == "cancelled"
    [m] = (await ctx.call("GET")).json()["sent"]
    assert (m["kind"], m["status"], m["created_by_name"]) == ("cancelled", "failed", None)

    smtp.error = None
    room = await make_room(ctx.s)
    r = await ctx.client.post("/api/admin/bookings/manual", headers=ctx.h, json={
        "guest_name": "New", "guest_email": "new@example.org", "guest_phone": "", "room_id": room.id,
        "start_date": "2030-01-01", "end_date": "2030-01-03"})
    assert r.status_code == 201, r.text
    [mail] = smtp.sent
    assert mail["To"] == "new@example.org" and "confirmed" in mail["Subject"] and "تم تأكيد حجزك" in mail.get_content()
