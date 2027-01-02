"""Contact-form messages: sent by the guest site, read by staff."""

from __future__ import annotations

import asyncio

import pytest
from alembic import command
from sqlalchemy import select, text, update
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool

from app.core.exceptions import TooManyAttemptsError
from app.models.models import AuditLog, LoginAttempt
from app.services import login_guard
from tests.db.conftest import alembic_config, recreate_and_migrate
from tests.db.factories import auth_headers_for, make_user


async def _send(client, name="Amira Hassan", message="Is parking available?"):
    resp = await client.post("/api/v1/contact/", json={"name": name, "email": "amira@example.com", "message": message})
    assert resp.status_code == 201, resp.text


async def test_message_reaches_staff_and_can_be_marked_read(db_client, db_session):
    desk = await make_user(db_session, role="front_desk")
    desk_id, headers = desk.id, auth_headers_for(desk)
    await _send(db_client, "First")
    await _send(db_client, "Second")

    listed = (await db_client.get("/api/admin/messages", headers=headers)).json()
    assert [m["name"] for m in listed] == ["Second", "First"]
    assert not any(m["is_read"] for m in listed)

    url = f"/api/admin/messages/{listed[0]['id']}"
    for _ in range(2):  # the second call changes nothing, so it isn't logged
        resp = await db_client.patch(url, headers=headers, json={"is_read": True})
        assert resp.status_code == 200 and resp.json()["is_read"] is True

    logged = (await db_session.execute(select(AuditLog).where(AuditLog.entity == "message"))).scalars().all()
    assert [(e.action, e.user_id, e.before, e.after) for e in logged] == [
        ("message.update", desk_id, {"is_read": False}, {"is_read": True}),
    ]


async def test_viewer_reads_but_cannot_mark_and_housekeeping_sees_nothing(db_client, db_session):
    viewer = auth_headers_for(await make_user(db_session, role="viewer"))
    cleaner = auth_headers_for(await make_user(db_session, role="housekeeping"))
    await _send(db_client)

    listed = await db_client.get("/api/admin/messages", headers=viewer)
    assert listed.status_code == 200 and len(listed.json()) == 1
    resp = await db_client.patch(f"/api/admin/messages/{listed.json()[0]['id']}", headers=viewer, json={"is_read": True})
    assert resp.status_code == 403
    assert (await db_client.get("/api/admin/messages", headers=cleaner)).status_code == 403


async def test_unknown_message(db_client, db_session):
    headers = auth_headers_for(await make_user(db_session, role="manager"))
    resp = await db_client.patch("/api/admin/messages/999999", headers=headers, json={"is_read": True})
    assert resp.status_code == 404 and resp.json()["detail"]["error_code"] == "MESSAGE_NOT_FOUND"


def test_database_that_ran_the_first_contact_migration_can_be_repaired(migrated_db: str):
    """The table once shipped under the guests-table migration's ID; see f3a4b5c6d7e8."""
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_contact").render_as_string(hide_password=False)
    recreate_and_migrate(scratch, "d5e6f7a8b9c0")

    def run(*statements: str):
        async def go():
            engine = create_async_engine(scratch, poolclass=NullPool)
            async with engine.begin() as conn:
                for sql in statements:
                    result = await conn.execute(text(sql))
                rows = result.all() if result.returns_rows else None
            await engine.dispose()
            return rows
        return asyncio.run(go())

    run(
        """CREATE TABLE contact_messages (
             id serial PRIMARY KEY, name varchar(160) NOT NULL, email varchar(255) NOT NULL, phone varchar(30),
             message text NOT NULL, is_read boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now())""",
        "CREATE INDEX ix_contact_messages_id ON contact_messages (id)",
        "CREATE INDEX ix_contact_messages_created_at ON contact_messages (created_at)",
        "INSERT INTO contact_messages (name, email, message) VALUES ('Amira', 'amira@example.com', 'Hello')",
        "UPDATE alembic_version SET version_num = 'e6f7a8b9c0d1'",
    )
    command.stamp(alembic_config(scratch), "d5e6f7a8b9c0")
    command.upgrade(alembic_config(scratch), "head")

    assert run("SELECT name FROM contact_messages") == [("Amira",)]
    assert run("SELECT to_regclass('guests') IS NOT NULL") == [(True,)]


async def test_contact_form_limits_one_visitor_but_not_sign_in(db_client, db_session):
    for n in range(5):
        await _send(db_client, f"Visitor {n}")
    resp = await db_client.post("/api/v1/contact/", json={"name": "Again", "email": "other@example.com", "message": "Hi"})
    assert resp.status_code == 429
    assert resp.json()["detail"]["message"] == "Too many messages. Try again in 15 min."
    assert int(resp.headers["Retry-After"]) > 0

    desk = auth_headers_for(await make_user(db_session, role="front_desk"))
    assert len((await db_client.get("/api/admin/messages", headers=desk)).json()) == 5
    # Sign-in has its own count.
    resp = await db_client.post("/api/v1/auth/login", json={"email": "amira@example.com", "password": "wrong"})
    assert resp.status_code == 401


async def test_contact_form_limits_everyone_together_and_opens_again(db_session, monkeypatch):
    monkeypatch.setattr(login_guard, "CONTACT_TOTAL", 3)
    for n in range(3):
        await login_guard.count_contact_message(db_session, f"10.0.0.{n}")
    with pytest.raises(TooManyAttemptsError):
        await login_guard.count_contact_message(db_session, "10.0.0.9")
    await db_session.execute(update(LoginAttempt).values(at=LoginAttempt.at - login_guard.WINDOW))
    await login_guard.count_contact_message(db_session, "10.0.0.9")
