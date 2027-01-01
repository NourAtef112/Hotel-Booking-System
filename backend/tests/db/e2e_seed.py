"""
Seed a throwaway database for the browser checks in web-app/e2e.

    python -m tests.db.e2e_seed postgresql+asyncpg://postgres:postgres@localhost:5555/university_housing_e2e_test

Drops and recreates the database (its name must contain "test"). Accounts are
<role>@e2e.ejust.edu.eg, password Passw0rd!. Restart a running backend afterwards.
"""

from __future__ import annotations

import asyncio
import random
import sys
from datetime import datetime, time, timedelta, timezone

from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine

from app.core.clock import local_today
from app.models.models import Booking, ContactMessage, Guest, MaintenanceTicket
from tests.db.conftest import _normalise, recreate_and_migrate
from tests.db.factories import make_room, make_user

ROOMS, PER_ROOM = 20, 30
TYPES = ["single", "double", "suite", "vip_suite"]


async def seed(url: str) -> None:
    rng = random.Random(1)
    engine = create_async_engine(url)
    async with AsyncSession(engine, expire_on_commit=False) as s:
        staff = {r: await make_user(s, role=r, email=f"{r}@e2e.ejust.edu.eg", full_name=f"{r.replace('_', ' ').title()} Tester")
                 for r in ("admin", "manager", "front_desk", "housekeeping", "maintenance", "viewer")}
        online = await make_user(s, email="online@e2e.ejust.edu.eg", full_name="Online Guest")
        now = datetime.now(timezone.utc)
        today = await local_today(s)
        n = 0
        for i in range(ROOMS):
            room = await make_room(s, room_number=str(100 + i), room_type=TYPES[i % 4], price_per_night=400 + 25 * i)
            day = today - timedelta(days=130)
            for _ in range(PER_ROOM):
                n += 1
                nights = rng.randint(1, 5)
                out = day + timedelta(days=nights)
                if out <= today:
                    status = rng.choices(["checked_out", "completed", "cancelled", "no_show"], [6, 2, 1, 1])[0]
                elif day <= today:
                    status = "checked_in" if day < today else "confirmed"
                else:
                    status = rng.choices(["confirmed", "pending", "cancelled"], [6, 2, 1])[0]
                guest = Guest(full_name=f"Guest {n:03d}", email=f"guest{n:03d}@example.org")
                s.add(guest)
                await s.flush()
                owner = online if n % 3 == 0 else staff["front_desk"]
                made = datetime.combine(day - timedelta(days=n % 15), time(10), timezone.utc)
                s.add(Booking(user_id=owner.id, created_by=owner.id, created_at=min(made, now - timedelta(minutes=700 - n)),
                              room_id=room.id, guest_id=guest.id, check_in=day,
                              check_out=out, status=status, total_price=room.price_per_night * nights))
                day = out + timedelta(days=rng.randint(0, 6))
        # One person entered twice (the ID numbers disagree), for the guests check.
        s.add_all([
            Guest(full_name="Mona Adel", email="mona@example.org", phone="+20 1001234567", national_id="29001011234567", flags=["faculty"]),
            Guest(full_name="Mona A. Adel", email="mona.adel@example.org", phone="01001234567", national_id="29001011234576", notes="Prefers a quiet room"),
        ])
        for name, text in (("Amira Hassan", "Is parking available?"), ("Youssef Adel", "Can I extend my stay?")):
            s.add(ContactMessage(name=name, email="visitor@example.org", message=text))
        for title, priority, status in (("AC not cooling", "urgent", "open"), ("Loose door handle", "low", "in_progress"), ("Broken lamp", "normal", "done")):
            s.add(MaintenanceTicket(room_id=room.id, title=title, priority=priority, status=status, created_by=staff["front_desk"].id,
                                    completed_at=now if status == "done" else None))
        await s.commit()
    await engine.dispose()


if __name__ == "__main__":
    recreate_and_migrate(_normalise(sys.argv[1]))
    asyncio.run(seed(_normalise(sys.argv[1])))
    print("seeded", ROOMS * PER_ROOM, "bookings")
