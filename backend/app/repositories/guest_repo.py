"""
guest_repo.py — Data access for guest profiles (table `guests`).

A guest is the person staying, which is not necessarily the account that made
the booking (manual bookings are made by staff). Matching rules, used by every
booking path so one person ends up with one profile:

  1. the registered account (guest-site bookings), then
  2. e-mail, case-insensitive, then
  3. phone number, ignoring spaces, dashes, dots and brackets.

No match → a new profile. Details provided with a booking are the most recent
ones the guest gave, so non-empty values overwrite the profile's.
Commit is the caller's responsibility.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Literal, Optional

from sqlalchemy import Numeric, cast, func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.models.models import Booking, Guest, Room

# Bookings that count towards a guest's stays, nights and spend.
# Stays that happened or are happening.
COUNTED_STATUSES = ("confirmed", "checked_in", "checked_out", "completed")

GuestSort = Literal["last_visit", "stays", "nights", "spent", "name"]


def normalize_email(value: str | None) -> str | None:
    value = (value or "").strip().lower()
    return value or None


def normalize_phone(value: str | None) -> str | None:
    value = re.sub(r"[\s\-().]", "", value or "")
    return value or None


def clean(value: str | None) -> str | None:
    value = (value or "").strip()
    return value or None


@dataclass
class GuestStats:
    guest: Guest
    stays: int
    nights: int
    spent: Decimal
    last_visit: Optional[date]
    confirmed: int
    pending: int


class GuestRepository:
    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    # ── Matching / writing ──────────────────────────────────────────────────

    async def find_match(
        self, *, user_id: int | None = None, email: str | None = None, phone: str | None = None
    ) -> Optional[Guest]:
        if user_id is not None:
            found = (await self.db.execute(select(Guest).where(Guest.user_id == user_id))).scalar_one_or_none()
            if found:
                return found
        if (e := normalize_email(email)) is not None:
            found = (await self.db.execute(
                select(Guest).where(func.lower(Guest.email) == e).order_by(Guest.id).limit(1)
            )).scalar_one_or_none()
            if found:
                return found
        if (p := normalize_phone(phone)) is not None:
            stored = func.regexp_replace(Guest.phone, r"[\s\-().]", "", "g")
            found = (await self.db.execute(
                select(Guest).where(stored == p).order_by(Guest.id).limit(1)
            )).scalar_one_or_none()
            if found:
                return found
        return None

    async def find_or_create(
        self,
        *,
        full_name: str,
        email: str | None = None,
        phone: str | None = None,
        university_id: str | None = None,
        national_id: str | None = None,
        user_id: int | None = None,
    ) -> Guest:
        fields = {
            "full_name": clean(full_name),
            "email": clean(email),
            "phone": clean(phone),
            "university_id": clean(university_id),
            "national_id": clean(national_id),
        }
        guest = await self.find_match(user_id=user_id, email=email, phone=phone)
        if guest is None:
            guest = Guest(user_id=user_id, **{k: v for k, v in fields.items()})
            if not guest.full_name:
                guest.full_name = "Unknown guest"
            self.db.add(guest)
        else:
            self.apply(guest, fields)
            if user_id is not None and guest.user_id is None:
                guest.user_id = user_id
        await self.db.flush()
        return guest

    @staticmethod
    def apply(guest: Guest, fields: dict) -> None:
        """Overwrite the profile with every non-empty value in `fields`."""
        for key, value in fields.items():
            value = clean(value) if isinstance(value, str) else value
            if value is not None:
                setattr(guest, key, value)

    # ── Reading ─────────────────────────────────────────────────────────────

    async def get(self, guest_id: int) -> Optional[Guest]:
        return (await self.db.execute(select(Guest).where(Guest.id == guest_id))).scalar_one_or_none()

    async def get_with_bookings(self, guest_id: int) -> Optional[Guest]:
        stmt = (
            select(Guest)
            .where(Guest.id == guest_id)
            .options(selectinload(Guest.bookings).selectinload(Booking.user))
            .execution_options(populate_existing=True)
        )
        return (await self.db.execute(stmt)).scalar_one_or_none()

    def _stats_columns(self):
        counted = Booking.status.in_(COUNTED_STATUSES)
        nights = Booking.check_out - Booking.check_in  # Postgres: date - date = integer days
        # Legacy manual bookings were stored with total_price 0; fall back to nights × rate.
        price = func.coalesce(func.nullif(Booking.total_price, 0), cast(nights, Numeric) * Room.price_per_night)
        return {
            "stays": func.count(Booking.id).filter(counted),
            "nights": func.coalesce(func.sum(nights).filter(counted), 0),
            "spent": func.coalesce(func.sum(price).filter(counted), 0),
            "last_visit": func.max(Booking.check_in).filter(Booking.status.notin_(("cancelled", "rejected", "no_show"))),
            "confirmed": func.count(Booking.id).filter(Booking.status == "confirmed"),
            "pending": func.count(Booking.id).filter(Booking.status == "pending"),
        }

    def _search_filter(self, q: str | None):
        q = (q or "").strip()
        if not q:
            return None
        like = f"%{q}%"
        phone_digits = normalize_phone(q)
        conds = [
            Guest.full_name.ilike(like),
            Guest.email.ilike(like),
            Guest.university_id.ilike(like),
            # National ID is matched exactly (staff type it from the ID card), so
            # partial searches can't be used to probe someone's number.
            Guest.national_id == q,
        ]
        if phone_digits:
            conds.append(func.regexp_replace(Guest.phone, r"[\s\-().]", "", "g").contains(phone_digits))
        return or_(*conds)

    async def search(
        self,
        *,
        q: str | None = None,
        sort: GuestSort = "last_visit",
        descending: bool = True,
        page: int = 1,
        page_size: int = 25,
    ) -> tuple[list[GuestStats], int]:
        cols = self._stats_columns()
        stmt = (
            select(Guest, *[c.label(name) for name, c in cols.items()])
            .outerjoin(Booking, Booking.guest_id == Guest.id)
            .outerjoin(Room, Room.id == Booking.room_id)
            .group_by(Guest.id)
        )
        count_stmt = select(func.count(Guest.id))
        cond = self._search_filter(q)
        if cond is not None:
            stmt = stmt.where(cond)
            count_stmt = count_stmt.where(cond)

        order_col = {
            "last_visit": cols["last_visit"],
            "stays": cols["stays"],
            "nights": cols["nights"],
            "spent": cols["spent"],
            "name": func.lower(Guest.full_name),
        }[sort]
        order = order_col.desc().nulls_last() if descending else order_col.asc().nulls_last()
        stmt = stmt.order_by(order, Guest.id.desc()).offset((page - 1) * page_size).limit(page_size)

        rows = (await self.db.execute(stmt)).all()
        total = (await self.db.execute(count_stmt)).scalar_one()
        items = [
            GuestStats(
                guest=r[0], stays=r.stays, nights=int(r.nights or 0), spent=Decimal(r.spent or 0),
                last_visit=r.last_visit, confirmed=r.confirmed, pending=r.pending,
            )
            for r in rows
        ]
        return items, total

    async def stats_for(self, guest_id: int) -> GuestStats | None:
        cols = self._stats_columns()
        stmt = (
            select(Guest, *[c.label(name) for name, c in cols.items()])
            .outerjoin(Booking, Booking.guest_id == Guest.id)
            .outerjoin(Room, Room.id == Booking.room_id)
            .where(Guest.id == guest_id)
            .group_by(Guest.id)
        )
        r = (await self.db.execute(stmt)).first()
        if r is None:
            return None
        return GuestStats(
            guest=r[0], stays=r.stays, nights=int(r.nights or 0), spent=Decimal(r.spent or 0),
            last_visit=r.last_visit, confirmed=r.confirmed, pending=r.pending,
        )

    async def totals(self) -> dict:
        """Directory-wide figures for the page header."""
        counted = Booking.status.in_(COUNTED_STATUSES)
        nights = Booking.check_out - Booking.check_in
        price = func.coalesce(func.nullif(Booking.total_price, 0), cast(nights, Numeric) * Room.price_per_night)
        guests = (await self.db.execute(select(func.count(Guest.id)))).scalar_one()
        row = (await self.db.execute(
            select(
                func.count(Booking.id).filter(counted).label("stays"),
                func.coalesce(func.sum(price).filter(counted), 0).label("revenue"),
            )
            .select_from(Booking)
            .join(Room, Room.id == Booking.room_id)
            .where(Booking.guest_id.isnot(None))
        )).one()
        return {"guests": guests, "stays": row.stays, "revenue": Decimal(row.revenue or 0)}
