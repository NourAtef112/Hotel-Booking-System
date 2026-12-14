"""
admin_search.py — One search box for the dashboard. Mounted under /api/admin.

  GET /search?q=   any staff

Returns up to LIMIT matches per group, and only the groups the user's role can
see: bookings (bookings.view), guests (guests.view), rooms (rooms.view) and
staff accounts (staff.manage).

What matches:
  bookings  "#12" or "12" (the id), guest name / email / phone, room number
  guests    name, email, phone, university ID; an exact national ID only for
            roles that may see ID numbers (never echoed back)
  rooms     room number
  staff     name, email
"""

from __future__ import annotations

from datetime import date

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.v1.auth import get_current_staff
from app.core.database import get_db
from app.core.permissions import Perm, is_staff, permissions_for
from app.models.models import Booking, Guest, Room, User
from app.services.guest_display import booking_response

router = APIRouter(tags=["admin-search"])

LIMIT = 6
MIN_TEXT = 2


class BookingHit(BaseModel):
    id: int
    guest_name: str
    room_number: str | None
    check_in: date
    check_out: date
    status: str


class GuestHit(BaseModel):
    id: int
    full_name: str
    email: str | None
    phone: str | None


class RoomHit(BaseModel):
    id: int
    room_number: str
    type: str
    hk_status: str
    availability: str


class StaffHit(BaseModel):
    id: int
    full_name: str | None
    email: str
    role: str
    is_active: bool


class SearchResults(BaseModel):
    q: str
    bookings: list[BookingHit] = []
    guests: list[GuestHit] = []
    rooms: list[RoomHit] = []
    staff: list[StaffHit] = []


def _like(term: str) -> str:
    """A case-insensitive 'contains' pattern with the user's % and _ taken literally."""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _only_digits(column):
    """A phone column with spaces, dashes and + removed, so "+20 100 555" matches "20100555"."""
    return func.regexp_replace(column, r"\D", "", "g")


def _digits(term: str) -> str:
    return "".join(c for c in term if c.isdigit())


@router.get("/search", response_model=SearchResults)
async def search(
    q: str = Query(default="", max_length=100),
    user: User = Depends(get_current_staff),
    session: AsyncSession = Depends(get_db),
) -> SearchResults:
    term = q.strip()
    out = SearchResults(q=term)
    id_term = term[1:] if term.startswith("#") else term
    booking_id = int(id_term) if id_term.isdigit() and len(id_term) <= 9 else None
    if len(term) < MIN_TEXT and booking_id is None:
        return out

    perms = permissions_for(user.role)
    pat = _like(term)
    phone = _digits(term)
    phone_pat = f"%{phone}%" if len(phone) >= 4 else None    # digits only: no wildcards possible

    if Perm.BOOKINGS_VIEW in perms:
        conds = [Guest.full_name.ilike(pat, escape="\\"), Guest.email.ilike(pat, escape="\\"),
                 User.full_name.ilike(pat, escape="\\"), User.email.ilike(pat, escape="\\"),
                 Room.room_number.ilike(pat, escape="\\")]
        if phone_pat:
            conds += [_only_digits(Guest.phone).like(phone_pat), _only_digits(Booking.phone_number).like(phone_pat)]
        if booking_id is not None:
            conds.append(Booking.id == booking_id)
        rows = (await session.execute(
            select(Booking)
            .join(Room, Room.id == Booking.room_id)
            .outerjoin(Guest, Guest.id == Booking.guest_id)
            .outerjoin(User, User.id == Booking.user_id)
            .where(or_(*conds))
            # An exact id first, then the most recent stays.
            .order_by((Booking.id == (booking_id or -1)).desc(), Booking.check_in.desc())
            .limit(LIMIT)
            .options(selectinload(Booking.user), selectinload(Booking.guest), selectinload(Booking.room))
        )).scalars().all()
        out.bookings = [BookingHit(id=b.id, guest_name=booking_response(b).guest_name,
                                   room_number=b.room.room_number if b.room else None,
                                   check_in=b.check_in, check_out=b.check_out, status=b.status) for b in rows]

    if Perm.GUESTS_VIEW in perms and len(term) >= MIN_TEXT:
        conds = [Guest.full_name.ilike(pat, escape="\\"), Guest.email.ilike(pat, escape="\\"),
                 Guest.university_id.ilike(pat, escape="\\")]
        if phone_pat:
            conds.append(_only_digits(Guest.phone).like(phone_pat))
        if Perm.GUESTS_VIEW_PII in perms:
            conds.append(Guest.national_id == term)
        rows = (await session.execute(
            select(Guest).where(or_(*conds)).order_by(func.lower(Guest.full_name)).limit(LIMIT)
        )).scalars().all()
        out.guests = [GuestHit(id=g.id, full_name=g.full_name, email=g.email, phone=g.phone) for g in rows]

    if Perm.ROOMS_VIEW in perms:
        rows = (await session.execute(
            select(Room).where(Room.is_active.is_(True), Room.room_number.ilike(pat, escape="\\"))
            .order_by(func.length(Room.room_number), Room.room_number).limit(LIMIT)
        )).scalars().all()
        out.rooms = [RoomHit(id=r.id, room_number=r.room_number, type=r.room_type, hk_status=r.hk_status,
                             availability=r.availability) for r in rows]

    if Perm.STAFF_MANAGE in perms and len(term) >= MIN_TEXT:
        rows = (await session.execute(
            select(User).where(or_(User.full_name.ilike(pat, escape="\\"), User.email.ilike(pat, escape="\\")))
            .order_by(User.is_active.desc(), func.lower(User.full_name)).limit(LIMIT * 3)
        )).scalars().all()
        out.staff = [StaffHit(id=u.id, full_name=u.full_name, email=u.email, role=u.role, is_active=u.is_active)
                     for u in rows if is_staff(u.role)][:LIMIT]

    return out
