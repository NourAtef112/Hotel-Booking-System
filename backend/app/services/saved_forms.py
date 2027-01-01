"""
saved_forms.py — Sending the same form twice counts once.

The dashboard makes up a request_id for each form it saves and sends the same
one again when it got no answer (a double click, a lost connection). An
endpoint that creates something asks `made()` first and calls `remember()` in
the same transaction as the change:

    if (made := await saved_forms.made(session, "hk_task", payload.request_id, actor.id)) is not None:
        return <the thing with id `made`>
    ...
    saved_forms.remember(session, "hk_task", payload.request_id, actor.id, task.id)
    await session.commit()

The folio keeps its request ids on its own rows (see api/admin_folio.py).
"""

from __future__ import annotations

from typing import Annotated

from fastapi import status
from pydantic import StringConstraints
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.models.models import SavedForm

RequestId = Annotated[str, StringConstraints(min_length=8, max_length=36)]


async def made(session: AsyncSession, entity: str, request_id: str | None, user_id: int) -> int | None:
    """Id of what this form already made, or None if it is new. Holds a lock until the
    transaction ends, so the same form sent twice at once waits for the first to finish."""
    if request_id is None:
        return None
    await session.execute(select(func.pg_advisory_xact_lock(func.hashtextextended(request_id, 0))))
    form = (await session.execute(
        select(SavedForm).where(SavedForm.request_id == request_id)
    )).scalar_one_or_none()
    if form is None:
        return None
    if (form.entity, form.user_id) != (entity, user_id):
        raise errors.api_error(status.HTTP_409_CONFLICT, "CONFLICT", "This form was already used. Refresh and try again.")
    return form.entity_id


def remember(session: AsyncSession, entity: str, request_id: str | None, user_id: int, entity_id: int) -> None:
    if request_id is not None:
        session.add(SavedForm(request_id=request_id, entity=entity, entity_id=entity_id, user_id=user_id))
