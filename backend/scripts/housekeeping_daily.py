"""
Daily housekeeping step: rooms whose guest stays another night become dirty,
with a stay-over clean for today.

Schedule it shortly after midnight (Cairo time), for example with cron:

    5 0 * * *  docker compose -f docker-compose.prod.yml exec -T backend \
                   python -m scripts.housekeeping_daily

It is safe to run more than once a day, and the dashboard's housekeeping board
runs the same step when it loads, so a missed run is caught up automatically.
"""
from __future__ import annotations

import asyncio

from app.core.clock import local_today
from app.core.database import AsyncSessionLocal
from app.services import audit_service as audit
from app.services import housekeeping_service as hk


async def main() -> None:
    async with AsyncSessionLocal() as session:
        today = await local_today(session)
        rooms = await hk.daily_run(session, today)
        if rooms:
            audit.record(session, actor_id=None, action="housekeeping.daily_run", entity="housekeeping",
                         entity_id=None, after={"date": today, "rooms": rooms})
        await session.commit()
    print(f"{today}: {len(rooms)} room(s) marked for a stay-over clean")


if __name__ == "__main__":
    asyncio.run(main())
