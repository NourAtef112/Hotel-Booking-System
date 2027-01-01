"""
revoked_tokens.py — Tokens whose owner signed out before they expired.

Kept in the database, so signing out holds across workers and restarts. Only a
SHA-256 is stored, and only until the token would expire anyway.
"""

from __future__ import annotations

import hashlib
from datetime import datetime, timedelta, timezone

from jose import JWTError, jwt
from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.models.models import RevokedToken


def _hash(token: str) -> str:
    # Without the signature: its last character can be changed and still verify,
    # which would turn a signed-out token into a "different", working one.
    return hashlib.sha256(token.rpartition(".")[0].encode()).hexdigest()


def _expiry(token: str) -> datetime:
    """The token's own expiry (our JWTs and Firebase's both carry `exp`)."""
    try:
        return datetime.fromtimestamp(int(jwt.get_unverified_claims(token)["exp"]), timezone.utc)
    except (JWTError, KeyError, TypeError, ValueError, OverflowError, OSError):
        return datetime.now(timezone.utc) + timedelta(hours=settings.ACCESS_TOKEN_EXPIRE_HOURS)


async def revoke(session: AsyncSession, token: str) -> None:
    await session.execute(delete(RevokedToken).where(RevokedToken.expires_at < datetime.now(timezone.utc)))
    await session.execute(
        insert(RevokedToken).values(token_hash=_hash(token), expires_at=_expiry(token)).on_conflict_do_nothing()
    )
    await session.commit()


async def is_revoked(session: AsyncSession, token: str) -> bool:
    found = await session.scalar(select(RevokedToken.token_hash).where(RevokedToken.token_hash == _hash(token)))
    return found is not None
