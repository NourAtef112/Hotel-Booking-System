"""
guest_profiles.py — Do-not-rent checks, finding duplicate profiles, merging them.

A do-not-rent guest can't be booked by staff, confirmed or checked in until a
manager clears the flag. The guest site still accepts their request (so it
never tells them); it then waits as pending like any other.
"""

from __future__ import annotations

from sqlalchemy import func, or_, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.models.models import Booking, Guest
from app.repositories.guest_repo import GuestRepository, clean

DO_NOT_RENT = "do_not_rent"
IDENTITY = ("email", "phone", "university_id", "national_id")


def refuse_if_flagged(guest: Guest | None) -> None:
    """Before confirming a booking or checking its guest in."""
    if guest is not None and DO_NOT_RENT in (guest.flags or []):
        raise errors.do_not_rent(guest.full_name, guest.do_not_rent_reason)


async def ensure_booking_allowed(session: AsyncSession, booking_id: int) -> None:
    """refuse_if_flagged for a booking whose guest is not loaded."""
    refuse_if_flagged((await session.execute(
        select(Guest).join(Booking, Booking.guest_id == Guest.id).where(Booking.id == booking_id)
        .execution_options(populate_existing=True)
    )).scalar_one_or_none())


async def ensure_person_allowed(
    session: AsyncSession, *, email: str | None, phone: str | None, national_id: str | None
) -> None:
    """Before booking for someone typed in by staff: their profile, or a flagged one with the same ID number."""
    refuse_if_flagged(await GuestRepository(session).find_match(email=email, phone=phone))
    if (number := clean(national_id)) is not None:
        refuse_if_flagged((await session.execute(
            select(Guest).where(Guest.national_id == number, Guest.flags.contains([DO_NOT_RENT])).limit(1)
        )).scalar_one_or_none())


# ── Duplicates ────────────────────────────────────────────────────────────────

def _keys() -> dict:
    """What two profiles of one person are likely to share. NULL never matches."""
    digits = func.regexp_replace(Guest.phone, r"\D", "", "g")
    return {
        "email": func.nullif(func.lower(func.trim(Guest.email)), ""),
        # The last 10 digits: +20 100 123 4567 and 0100 123 4567 are one number.
        "phone": func.nullif(func.right(digits, 10), ""),
        "national_id": func.nullif(func.trim(Guest.national_id), ""),
        "university_id": func.nullif(func.lower(func.trim(Guest.university_id)), ""),
        "name": func.nullif(func.lower(func.regexp_replace(func.trim(Guest.full_name), r"\s+", " ", "g")), ""),
    }


def shares_details():
    """Condition: some other profile has the same e-mail, phone or ID. Names alone are too common to count."""
    found = []
    for name, key in _keys().items():
        if name != "name":
            groups = select(key).where(key.isnot(None)).group_by(key).having(func.count() > 1)
            found.append(key.in_(groups))
    return or_(*found)


async def duplicates_of(session: AsyncSession, guest_id: int, limit: int = 10) -> list[tuple[int, list[str]]]:
    """(guest id, what they share), most in common first."""
    keys = _keys()
    mine = (await session.execute(select(*keys.values()).where(Guest.id == guest_id))).one()
    same = {n: k == v for (n, k), v in zip(keys.items(), mine) if v is not None}
    if not same:
        return []
    rows = (await session.execute(
        select(Guest.id, *(func.coalesce(c, False) for c in same.values())).where(Guest.id != guest_id, or_(*same.values()))
        .order_by(Guest.id).limit(50)
    )).all()
    hits = [(r[0], [n for n, hit in zip(same, r[1:]) if hit]) for r in rows]
    return sorted(hits, key=lambda h: (-len(h[1]), h[0]))[:limit]


async def merge(session: AsyncSession, keep_id: int, other_id: int, *, allow_different_ids: bool) -> tuple[Guest, Guest]:
    """Move everything of `other` onto `keep` and delete `other`. Returns both (other detached from the table).

    What `keep` already has wins; its gaps are filled from `other`, and any
    contact detail that lost is written into the notes.
    """
    rows = (await session.execute(
        select(Guest).where(Guest.id.in_((keep_id, other_id))).order_by(Guest.id)
        .with_for_update().execution_options(populate_existing=True)
    )).scalars().all()
    found = {g.id: g for g in rows}
    for gid in (keep_id, other_id):
        if gid not in found:
            raise errors.guest_not_found(gid)
    keep, other = found[keep_id], found[other_id]
    if keep.user_id is not None and other.user_id is not None:
        raise errors.api_error(
            409, "BOTH_HAVE_ACCOUNTS",
            "Both profiles belong to a registered website account, so they can't be merged.")
    a, b = clean(keep.national_id), clean(other.national_id)
    if a and b and a != b and not allow_different_ids:
        raise errors.api_error(
            409, "DIFFERENT_IDS",
            "These profiles have different national ID numbers, so they may be two people. Merge anyway?")

    session.expunge(other)
    await session.execute(update(Booking).where(Booking.guest_id == other_id).values(guest_id=keep_id)
                          .execution_options(synchronize_session=False))
    await session.execute(Guest.__table__.delete().where(Guest.id == other_id))

    lost = [other.full_name] if other.full_name.strip().lower() != keep.full_name.strip().lower() else []
    for field in (*IDENTITY, "nationality"):
        mine, theirs = clean(getattr(keep, field)), clean(getattr(other, field))
        if mine is None:
            setattr(keep, field, theirs)
        elif theirs and theirs.lower() != mine.lower() and field != "national_id":   # never an ID number in notes
            lost.append(theirs)
    notes = [clean(keep.notes), clean(other.notes), f"Merged profile: {', '.join(lost)}" if lost else None]
    keep.notes = "\n".join(n for n in notes if n) or None
    keep.flags = [f for f in ("vip", "faculty", DO_NOT_RENT) if f in {*(keep.flags or []), *(other.flags or [])}]
    keep.do_not_rent_reason = keep.do_not_rent_reason or other.do_not_rent_reason
    keep.user_id = keep.user_id if keep.user_id is not None else other.user_id
    await session.flush()
    return keep, other
