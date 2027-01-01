"""
login_guard.py — Slows down password guessing.

Each sign-in attempt is saved before the password is checked and removed again
when it was right, so what stays in login_attempts are the wrong ones. Saving
first means that many requests sent at once are counted too. The counts live in
the database: they hold across workers and restarts.

Two limits apply to an account within WINDOW:
  PER_PLACE    from one address. Someone guessing from elsewhere does not
               normally lock out the real owner.
  PER_ACCOUNT  from all addresses together, because the address can be faked.

Unknown e-mails are counted in the same way, so the answer does not reveal
which accounts exist.
"""

from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, insert, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.exceptions import TooManyAttemptsError
from app.models.models import LoginAttempt

WINDOW = timedelta(minutes=15)
PER_PLACE = 5
PER_ACCOUNT = 20


def _key(email: str) -> str:
    return email.strip().lower()[:255]


async def start(session: AsyncSession, email: str, ip: str | None) -> int:
    """Count this attempt and return its id. Raises TooManyAttemptsError when over a limit."""
    now = datetime.now(timezone.utc)
    key, place = _key(email), ip or ""
    await _delete_old(session, now)
    attempt_id = await session.scalar(
        insert(LoginAttempt).values(email=key, ip=place, at=now).returning(LoginAttempt.id)
    )
    await session.commit()

    earlier = (
        select(LoginAttempt.at)
        .where(LoginAttempt.email == key, LoginAttempt.at > now - WINDOW, LoginAttempt.id < attempt_id)
        .order_by(LoginAttempt.at.desc())
    )
    # The attempt that must become older than WINDOW before there is room for another.
    blocking = [
        await session.scalar(earlier.where(LoginAttempt.ip == place).offset(PER_PLACE - 1).limit(1)),
        await session.scalar(earlier.offset(PER_ACCOUNT - 1).limit(1)),
    ]
    waits = [at + WINDOW - now for at in blocking if at is not None]
    if waits:
        # Not counted: trying again while locked must not make the wait longer.
        await session.execute(delete(LoginAttempt).where(LoginAttempt.id == attempt_id))
        await session.commit()
        raise TooManyAttemptsError(max(1, math.ceil(max(waits).total_seconds())))
    return attempt_id


async def succeeded(session: AsyncSession, attempt_id: int, email: str, ip: str | None) -> None:
    """The password was right: forget this attempt and the wrong ones from the same place."""
    await session.execute(
        delete(LoginAttempt).where(
            (LoginAttempt.id == attempt_id)
            | ((LoginAttempt.email == _key(email)) & (LoginAttempt.ip == (ip or "")))
        )
    )
    await session.commit()


async def clear(session: AsyncSession, email: str) -> None:
    """Lift the limit for an account, e.g. after a manager reset its password. Caller commits."""
    await session.execute(delete(LoginAttempt).where(LoginAttempt.email == _key(email)))


async def _delete_old(session: AsyncSession, now: datetime) -> None:
    old = (
        select(LoginAttempt.id).where(LoginAttempt.at <= now - WINDOW)
        .limit(500).with_for_update(skip_locked=True)
    )
    await session.execute(
        delete(LoginAttempt).where(LoginAttempt.id.in_(old)).execution_options(synchronize_session=False)
    )
