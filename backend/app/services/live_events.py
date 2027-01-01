"""
live_events.py — Fan out committed staff actions to open dashboards.

Every audit_log insert fires pg_notify('admin_events', ...) from a trigger
(migration e2f3a4b5c6d7), and Postgres delivers it only on commit. Each server
process keeps one LISTEN connection and copies each event into the queue of
every dashboard connected to that process, so several workers all hear every
change.

If the LISTEN connection drops, events may be missed: after reconnecting, the
hub sends {"type": "resync"} so dashboards refetch everything.
"""

from __future__ import annotations

import asyncio
import json
import logging
from typing import Any, Callable

from sqlalchemy.ext.asyncio import AsyncEngine

log = logging.getLogger(__name__)

CHANNEL = "admin_events"
QUEUE_SIZE = 200
KEEPALIVE_SECONDS = 30
RETRY_MAX_SECONDS = 30


class Hub:
    def __init__(self, engine_factory: Callable[[], AsyncEngine]):
        self._engine_factory = engine_factory
        self._subs: set[asyncio.Queue] = set()
        self._task: asyncio.Task | None = None
        self.connected = asyncio.Event()

    # ── Subscribers ──
    def subscribe(self) -> asyncio.Queue:
        self._ensure_running()
        q: asyncio.Queue = asyncio.Queue(maxsize=QUEUE_SIZE)
        self._subs.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue) -> None:
        self._subs.discard(q)

    @property
    def subscriber_count(self) -> int:
        return len(self._subs)

    def publish(self, event: dict[str, Any]) -> None:
        for q in list(self._subs):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                # A stalled client: drop its backlog and tell it to refetch instead.
                while not q.empty():
                    q.get_nowait()
                q.put_nowait({"type": "resync"})

    # ── LISTEN connection ──
    def _ensure_running(self) -> None:
        if self._task is None or self._task.done():
            self._task = asyncio.get_running_loop().create_task(self._run(), name="live-events-listener")

    def _on_notify(self, _conn, _pid, _channel, payload: str) -> None:
        try:
            event = json.loads(payload)
        except ValueError:
            return
        event["type"] = "change"
        self.publish(event)

    async def _run(self) -> None:
        delay = 1
        first = True
        while True:
            try:
                async with self._engine_factory().connect() as conn:
                    raw = await conn.get_raw_connection()
                    driver = raw.driver_connection
                    lost = asyncio.Event()
                    driver.add_termination_listener(lambda _c: lost.set())   # hear a drop at once
                    await driver.add_listener(CHANNEL, self._on_notify)
                    self.connected.set()
                    if not first:
                        self.publish({"type": "resync"})
                    first, delay = False, 1
                    try:
                        while not lost.is_set():
                            try:
                                await asyncio.wait_for(lost.wait(), timeout=KEEPALIVE_SECONDS)
                            except asyncio.TimeoutError:
                                await driver.execute("SELECT 1")   # a half-open connection fails here
                        raise ConnectionError("LISTEN connection closed")
                    finally:
                        self.connected.clear()
                        try:
                            await driver.remove_listener(CHANNEL, self._on_notify)
                        except Exception:  # connection already gone
                            pass
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # pragma: no cover - depends on the network
                log.warning("live events: listener lost (%s); retrying in %ss", exc, delay)
                await asyncio.sleep(delay)
                delay = min(delay * 2, RETRY_MAX_SECONDS)

    async def stop(self) -> None:
        if self._task is not None:
            self._task.cancel()
            try:
                await self._task
            except (asyncio.CancelledError, Exception):
                pass
            self._task = None


def _app_engine() -> AsyncEngine:
    from app.core.database import engine
    return engine


hub = Hub(_app_engine)
