"""
clock.py — The guest house's calendar day.

"Today" is the day in Africa/Cairo, taken from Postgres so neither the server's
own time zone nor a missing tz package on the host matters.
"""

from __future__ import annotations

from datetime import date

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

LOCAL_TZ = "Africa/Cairo"


async def local_today(session: AsyncSession) -> date:
    return (await session.execute(select(func.date(func.timezone(LOCAL_TZ, func.now()))))).scalar_one()
