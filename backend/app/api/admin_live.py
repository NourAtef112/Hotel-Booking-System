"""
admin_live.py — Live updates and the notification feed. Mounted under /api/admin.

  GET  /events                          any staff  Server-Sent Events stream
  GET  /notifications                   any staff  this user's feed
  POST /notifications/read              any staff  {"up_to_id"}: mark read
  POST /notifications/clear             any staff  {"up_to_id"}: hide up to here
  POST /notifications/{id}/dismiss      any staff  hide one entry

The stream sends `event: change` with {id, action, entity, entity_id, user_id}
for each committed staff action (ids only: the dashboard refetches what the
user may see), `event: resync` when events may have been missed, and a comment
line every few seconds to keep proxies from closing it. It ends when the
token expires; the dashboard reconnects with its current token.
"""

from __future__ import annotations

import asyncio
import json
import time
from datetime import datetime

from fastapi import APIRouter, Depends, Request, Response, status
from fastapi.responses import StreamingResponse
from fastapi.security import OAuth2PasswordBearer
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.v1.auth import get_current_staff
from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.user import User
from app.services import live_events
from app.services import notifications as notes

router = APIRouter(tags=["admin-live"])
_bearer = OAuth2PasswordBearer(tokenUrl="/api/v1/auth/login")

HEARTBEAT_SECONDS = 15
MAX_STREAM_SECONDS = 3600   # reconnecting re-checks the account, even for long-lived tokens


def _stream_deadline(token: str) -> float:
    payload = decode_access_token(token) or {}
    exp = payload.get("exp")
    limit = time.time() + MAX_STREAM_SECONDS
    return min(float(exp), limit) if exp else limit


def _sse(event: str, data: dict, event_id: int | None = None) -> str:
    head = f"id: {event_id}\n" if event_id else ""
    return f"{head}event: {event}\ndata: {json.dumps(data, separators=(',', ':'))}\n\n"


async def event_stream(queue: asyncio.Queue, deadline: float, request: Request | None = None):
    yield _sse("hello", {"type": "hello"})
    while True:
        left = deadline - time.time()
        if left <= 0:
            return
        if request is not None and await request.is_disconnected():
            return
        try:
            ev = await asyncio.wait_for(queue.get(), timeout=min(HEARTBEAT_SECONDS, left))
        except asyncio.TimeoutError:
            yield ": ping\n\n"
            continue
        if ev.get("type") == "resync":
            yield _sse("resync", {"type": "resync"})
        else:
            yield _sse("change", {k: ev.get(k) for k in ("id", "action", "entity", "entity_id", "user_id")}, ev.get("id"))


@router.get("/events")
async def events(
    request: Request,
    token: str = Depends(_bearer),
    _user: User = Depends(get_current_staff),
) -> StreamingResponse:
    hub = live_events.hub
    queue = hub.subscribe()

    async def body():
        try:
            async for chunk in event_stream(queue, _stream_deadline(token), request):
                yield chunk
        finally:
            hub.unsubscribe(queue)

    return StreamingResponse(body(), media_type="text/event-stream", headers={
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",        # nginx: don't hold events back
    })


# ── Notification feed ─────────────────────────────────────────────────────────

class NotificationOut(BaseModel):
    id: int
    kind: str
    title: str
    body: str
    link: str | None
    at: datetime
    read: bool


class NotificationFeed(BaseModel):
    items: list[NotificationOut]
    unread: int
    latest_id: int


class UpTo(BaseModel):
    up_to_id: int = Field(ge=0)


@router.get("/notifications", response_model=NotificationFeed)
async def get_notifications(
    user: User = Depends(get_current_staff),
    session: AsyncSession = Depends(get_db),
) -> NotificationFeed:
    items, unread, latest = await notes.feed(session, user)
    return NotificationFeed(items=[NotificationOut(**i.__dict__) for i in items], unread=unread, latest_id=latest)


@router.post("/notifications/read", status_code=status.HTTP_204_NO_CONTENT)
async def read_notifications(
    payload: UpTo,
    user: User = Depends(get_current_staff),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await notes.mark_read(session, user.id, payload.up_to_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notifications/clear", status_code=status.HTTP_204_NO_CONTENT)
async def clear_notifications(
    payload: UpTo,
    user: User = Depends(get_current_staff),
    session: AsyncSession = Depends(get_db),
) -> Response:
    await notes.clear(session, user.id, payload.up_to_id)
    await session.commit()
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/notifications/{audit_id}/dismiss", status_code=status.HTTP_204_NO_CONTENT)
async def dismiss_notification(
    audit_id: int,
    user: User = Depends(get_current_staff),
    session: AsyncSession = Depends(get_db),
) -> Response:
    try:
        await notes.dismiss(session, user.id, audit_id)
        await session.commit()
    except IntegrityError:
        await session.rollback()
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "NOTIFICATION_NOT_FOUND",
                               f"Notification #{audit_id} was not found.")
    return Response(status_code=status.HTTP_204_NO_CONTENT)
