"""Limit on wrong passwords, and signing out that holds (real database)."""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

from app.core import security
from app.core.exceptions import TooManyAttemptsError
from app.models.models import AuditLog, LoginAttempt, RevokedToken
from app.services import login_guard, revoked_tokens
from tests.db.factories import auth_headers_for, make_user

EMAIL, PASSWORD = "desk@test.ejust.edu.eg", "DeskPass1!"


@pytest.fixture
async def desk(db_session):
    user = await make_user(db_session, role="front_desk", email=EMAIL)
    user.hashed_password = security.hash_password(PASSWORD)
    await db_session.flush()
    return user


async def sign_in(client, password=PASSWORD, email=EMAIL):
    return await client.post("/api/v1/auth/login", json={"email": email, "password": password})


async def _age(session, minutes):
    await session.execute(update(LoginAttempt).values(at=LoginAttempt.at - timedelta(minutes=minutes)))


# ── Wrong passwords ───────────────────────────────────────────────────────────

async def test_pauses_after_five_wrong_passwords(db_client, db_session, desk):
    for _ in range(login_guard.PER_PLACE):
        assert (await sign_in(db_client, "wrong-pass")).status_code == 401

    for password in ("wrong-pass", PASSWORD):   # even the right one: a guesser must learn nothing
        blocked = await sign_in(db_client, password)
        assert blocked.status_code == 429
        assert blocked.json()["detail"] == {
            "error_code": "TOO_MANY_ATTEMPTS", "message": "Too many wrong passwords. Try again in 15 min."}
        assert 0 < int(blocked.headers["retry-after"]) <= 15 * 60
    assert (await sign_in(db_client, "wrong-pass", email=EMAIL.upper())).status_code == 429

    await _age(db_session, 15)
    assert (await sign_in(db_client)).status_code == 200


async def test_trying_while_paused_does_not_make_it_longer(db_client, db_session, desk):
    for _ in range(5):
        await sign_in(db_client, "wrong-pass")
    await _age(db_session, 10)
    for _ in range(8):
        assert (await sign_in(db_client, "wrong-pass")).status_code == 429
    assert "in 5 min" in (await sign_in(db_client)).json()["detail"]["message"]
    await _age(db_session, 5)
    assert (await sign_in(db_client)).status_code == 200


async def test_right_password_starts_the_count_again(db_client, db_session, desk):
    for _ in range(2):
        for _ in range(4):
            assert (await sign_in(db_client, "wrong-pass")).status_code == 401
        assert (await sign_in(db_client)).status_code == 200
    assert await db_session.scalar(select(func.count()).select_from(LoginAttempt)) == 0


async def test_unknown_email_gets_the_same_answers(db_client, desk):
    known = [(r.status_code, r.json()) for r in [await sign_in(db_client, "wrong-pass") for _ in range(6)]]
    unknown = [(r.status_code, r.json())
               for r in [await sign_in(db_client, "wrong-pass", "nobody@test.ejust.edu.eg") for _ in range(6)]]
    assert known == unknown


async def test_other_accounts_and_places_are_not_paused(db_client, db_session, desk):
    for _ in range(5):
        await sign_in(db_client, "wrong-pass", "someone.else@test.ejust.edu.eg")
        await login_guard.start(db_session, EMAIL, "203.0.113.9")
    assert (await sign_in(db_client)).status_code == 200


async def test_limit_for_one_account_from_all_places(db_session):
    for i in range(login_guard.PER_ACCOUNT):
        await login_guard.start(db_session, EMAIL, f"203.0.113.{i}")
    with pytest.raises(TooManyAttemptsError):
        await login_guard.start(db_session, EMAIL, "198.51.100.1")


async def test_manager_reset_lifts_the_pause(db_client, desk, admin_headers):
    for _ in range(5):
        await sign_in(db_client, "wrong-pass")
    assert (await sign_in(db_client)).status_code == 429
    reset = await db_client.post(f"/api/admin/staff/{desk.id}/reset-password", headers=admin_headers)
    assert (await sign_in(db_client, reset.json()["temporary_password"])).status_code == 200


async def test_requests_sent_at_once_are_all_counted(migrated_db):
    """Real separate connections, as with several workers."""
    engine = create_async_engine(migrated_db, poolclass=NullPool)
    email = "at.once@test.ejust.edu.eg"

    async def attempt():
        async with AsyncSession(engine) as session:
            try:
                await login_guard.start(session, email, "203.0.113.5")
                return True
            except TooManyAttemptsError:
                return False
    try:
        allowed = sum(await asyncio.gather(*(attempt() for _ in range(30))))
        assert 1 <= allowed <= 10      # a few may overlap; without saving first it is all 30
        assert not await attempt()
    finally:
        async with engine.begin() as conn:
            await conn.execute(delete(LoginAttempt).where(LoginAttempt.email == email))
        await engine.dispose()


# ── Signing out ───────────────────────────────────────────────────────────────

async def test_signed_out_token_stops_working(db_client, db_session, desk):
    first = (await sign_in(db_client)).json()["access_token"]
    second = (await sign_in(db_client)).json()["access_token"]
    assert first != second
    h = {"Authorization": f"Bearer {first}"}
    assert (await db_client.get("/api/admin/rooms", headers=h)).status_code == 200
    assert (await db_client.post("/api/v1/auth/logout", headers=h)).status_code == 200

    # Saved in the database, so a restart or another worker knows it too.
    row = await db_session.scalar(select(RevokedToken))
    assert first not in row.token_hash
    assert row.expires_at > datetime.now(timezone.utc) + timedelta(hours=23)
    for path in ("/api/v1/auth/me", "/api/admin/rooms", "/api/admin/events"):
        assert (await db_client.get(path, headers=h)).status_code == 401, path
    assert (await db_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {second}"})).status_code == 200


async def test_changing_the_signature_does_not_revive_a_token(db_client, desk):
    h = auth_headers_for(desk)
    token = h["Authorization"].split()[1]
    await db_client.post("/api/v1/auth/logout", headers=h)
    alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"
    same = [token[:-1] + c for c in alphabet if security.decode_access_token(token[:-1] + c)]
    assert len(same) > 1      # variants that still verify do exist
    for t in same:
        assert (await db_client.get("/api/v1/auth/me", headers={"Authorization": f"Bearer {t}"})).status_code == 401


async def test_expired_entries_are_removed(db_session, desk):
    db_session.add(RevokedToken(token_hash="old", expires_at=datetime.now(timezone.utc) - timedelta(minutes=1)))
    await db_session.flush()
    token = auth_headers_for(desk)["Authorization"].split()[1]
    await revoked_tokens.revoke(db_session, token)
    await revoked_tokens.revoke(db_session, token)   # twice is harmless
    assert await db_session.scalar(select(func.count()).select_from(RevokedToken)) == 1


# ── Changing your own password ────────────────────────────────────────────────

NEW = "MyOwnPass2!"


async def change(client, user, current=PASSWORD, new=NEW):
    return await client.post("/api/v1/auth/me/password", headers=auth_headers_for(user),
                             json={"current_password": current, "new_password": new})


@pytest.mark.parametrize("role", ["manager", "housekeeping", "viewer"])
async def test_every_role_can_change_their_own_password(db_client, db_session, role):
    user = await make_user(db_session, role=role, email=EMAIL)
    user.hashed_password = security.hash_password(PASSWORD)
    await db_session.flush()
    assert (await change(db_client, user)).status_code == 204
    assert (await sign_in(db_client)).status_code == 401
    assert (await sign_in(db_client, NEW)).status_code == 200

    entry = await db_session.scalar(select(AuditLog).where(AuditLog.action == "auth.change_password"))
    assert (entry.user_id, entry.entity_id) == (user.id, user.id)
    assert not entry.before and not entry.after     # no password, not even hashed


@pytest.mark.parametrize("current, new, code", [
    ("wrong-pass", NEW, "WRONG_PASSWORD"), (PASSWORD, PASSWORD, "SAME_PASSWORD"), (PASSWORD, "short", None)])
async def test_refused_password_changes(db_client, desk, current, new, code):
    answer = await change(db_client, desk, current, new)
    assert answer.status_code == 422       # never 401, which would end the session in the dashboard
    if code:
        assert answer.json()["detail"]["error_code"] == code
    assert (await sign_in(db_client)).status_code == 200


async def test_guessing_the_current_password_is_limited(db_client, desk):
    for _ in range(3):
        assert (await change(db_client, desk, "wrong-pass")).status_code == 422
    for _ in range(2):
        old_way = await db_client.patch("/api/v1/auth/me", headers=auth_headers_for(desk),
                                        json={"password": NEW, "current_password": "wrong-pass"})
        assert old_way.status_code == 401
    assert (await change(db_client, desk)).status_code == 429
    assert (await db_client.patch("/api/v1/auth/me", headers=auth_headers_for(desk),
                                  json={"password": NEW, "current_password": PASSWORD})).status_code == 429


async def test_password_change_is_for_signed_in_staff(db_client, db_session):
    body = {"current_password": PASSWORD, "new_password": NEW}
    assert (await db_client.post("/api/v1/auth/me/password", json=body)).status_code == 401
    guest = await make_user(db_session, role="guest", email="guest@test.example.org")
    assert (await change(db_client, guest)).status_code == 403
