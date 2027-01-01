"""Sending the same form twice makes one thing (services/saved_forms.py), against a real database."""

from __future__ import annotations

import asyncio

import pytest
from sqlalchemy import func, select, text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from app.core.config import settings
from app.models.models import AuditLog, Booking, GuestMessage, HousekeepingTask, MaintenanceTicket, RoomBlock, SavedForm
from app.services import mailer, saved_forms
from tests.db.factories import auth_headers_for, days_from_today, make_booking, make_room, make_user

ID = "form-0001-abcd"


def day(n):
    return days_from_today(n).isoformat()


async def count(session, model):
    return await session.scalar(select(func.count()).select_from(model))


FORMS = {
    "booking": ("/api/admin/bookings/manual", Booking,
                lambda room: {"guest_name": "Mona Adel", "guest_phone": "+201001234567", "room_id": room,
                              "start_date": day(5), "end_date": day(7)}),
    "task": ("/api/admin/housekeeping/tasks", HousekeepingTask,
             lambda room: {"room_id": room, "kind": "pickup", "notes": "Towels"}),
    "ticket": ("/api/admin/maintenance/tickets", MaintenanceTicket,
               lambda room: {"room_id": room, "title": "AC not cooling",
                             "block": {"start_date": day(1), "end_date": day(2)}}),
    "block": ("/api/admin/room-blocks", RoomBlock,
              lambda room: {"room_id": room, "start_date": day(1), "end_date": day(3), "reason": "Painting"}),
}


@pytest.mark.parametrize("name", FORMS)
async def test_same_form_twice_makes_one(db_client, db_session, admin_headers, name):
    path, model, body = FORMS[name]
    room = await make_room(db_session)
    form = body(room.id)
    first = await db_client.post(path, json={**form, "request_id": ID}, headers=admin_headers)
    assert first.status_code == 201, first.text
    logged = await count(db_session, AuditLog)
    again = await db_client.post(path, json={**form, "request_id": ID}, headers=admin_headers)
    assert again.status_code == 201, again.text
    assert again.json() == first.json()
    assert await count(db_session, model) == 1
    assert await count(db_session, AuditLog) == logged      # and no second entry or notification


async def test_other_ids_and_no_id_are_separate(db_client, db_session, admin_headers):
    path, model, body = FORMS["task"]
    form = body((await make_room(db_session)).id)
    for request_id in ("form-0001-aaaa", "form-0002-bbbb", None, None):
        r = await db_client.post(path, json={**form, "request_id": request_id}, headers=admin_headers)
        assert r.status_code == 201
    assert await count(db_session, model) == 4


async def test_refused_form_can_be_corrected(db_client, db_session, admin_headers):
    path, model, body = FORMS["block"]
    form = body((await make_room(db_session)).id)
    bad = await db_client.post(path, json={**form, "reason": " ", "request_id": ID}, headers=admin_headers)
    assert bad.status_code == 422
    assert await count(db_session, SavedForm) == 0
    assert (await db_client.post(path, json={**form, "request_id": ID}, headers=admin_headers)).status_code == 201


async def test_id_of_another_form_or_person_is_refused(db_client, db_session, admin_headers):
    room = (await make_room(db_session)).id
    path, _, body = FORMS["task"]
    await db_client.post(path, json={**body(room), "request_id": ID}, headers=admin_headers)
    other_path, other_model, other_body = FORMS["ticket"]
    r = await db_client.post(other_path, json={**other_body(room), "request_id": ID}, headers=admin_headers)
    assert r.status_code == 409 and await count(db_session, other_model) == 0
    someone = auth_headers_for(await make_user(db_session, role="manager", email="m@test.ejust.edu.eg"))
    assert (await db_client.post(path, json={**body(room), "request_id": ID}, headers=someone)).status_code == 409


async def test_guest_gets_one_email(db_client, db_session, admin_headers, admin_user, monkeypatch):
    monkeypatch.setattr(settings, "SMTP_HOST", "smtp.test")
    monkeypatch.setattr(settings, "SMTP_FROM", "housing@test.ejust.edu.eg")
    sent = []

    async def send(*args, **kwargs):
        sent.append(args)
    monkeypatch.setattr(mailer, "send", send)
    guest = await make_user(db_session, email="guest@test.ejust.edu.eg")
    b = await make_booking(db_session, user=guest, room=await make_room(db_session), phone_number="+201001234567")
    path = f"/api/admin/bookings/{b.id}/messages"
    mail = {"channel": "email", "subject": "Hello", "body": "See you soon", "request_id": ID}
    answers = [await db_client.post(path, json=mail, headers=admin_headers) for _ in range(2)]
    assert [a.status_code for a in answers] == [201, 201], answers[0].text
    assert answers[0].json() == answers[1].json()
    assert len(sent) == 1 and await count(db_session, GuestMessage) == 1

    chat = {"channel": "whatsapp", "body": "See you soon", "request_id": "form-0002-abcd"}
    links = [(await db_client.post(path, json=chat, headers=admin_headers)).json()["link"] for _ in range(2)]
    assert links[0] and links[0] == links[1]


async def test_sent_at_the_same_moment(migrated_db):
    """Two real connections: the second waits for the first and then finds its result."""
    engine = create_async_engine(migrated_db, poolclass=NullPool)
    made = []
    try:
        async with AsyncSession(engine) as s:
            user = (await make_user(s, role="admin", email="same.moment@test.ejust.edu.eg")).id
            await s.commit()

        async def save(n):
            async with AsyncSession(engine) as s:
                if await saved_forms.made(s, "hk_task", "same-moment-id", user) is None:
                    await asyncio.sleep(0.2)
                    saved_forms.remember(s, "hk_task", "same-moment-id", user, n)
                    made.append(n)
                    await s.commit()
        await asyncio.gather(*(save(n) for n in range(1, 6)))
        assert len(made) == 1
    finally:
        async with engine.begin() as conn:
            await conn.execute(text("DELETE FROM users WHERE email = 'same.moment@test.ejust.edu.eg'"))
        await engine.dispose()
