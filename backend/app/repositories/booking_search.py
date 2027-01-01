"""
booking_search.py — "Does this booking match what staff typed?"

Shared by the bookings list and the global search. The query must join Room
and outer-join Guest and User (the booking's account).
"""

from __future__ import annotations

from sqlalchemy import and_, func

from app.models.models import Booking, Guest, Room, User


def like(term: str) -> str:
    """A 'contains' pattern with the user's % and _ taken literally (use with escape="\\\\")."""
    escaped = term.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def only_digits(column):
    """A phone column with spaces, dashes and + removed, so "+20 100 555" matches "20100555"."""
    return func.regexp_replace(column, r"\D", "", "g")


def phone_pattern(term: str) -> str | None:
    digits = "".join(c for c in term if c.isdigit())
    return f"%{digits}%" if len(digits) >= 4 else None  # digits only: no wildcards possible


def booking_id_in(term: str) -> int | None:
    """12 for "12" or "#12"."""
    t = term[1:] if term.startswith("#") else term
    return int(t) if t.isascii() and t.isdigit() and len(t) <= 9 else None


def booking_conditions(term: str) -> list:
    """OR these together: the id, guest name / e-mail / phone, or room number."""
    pat = like(term)
    # The account counts only when there is no guest profile: on staff-made
    # bookings it is the staff member, not the guest.
    no_profile = Booking.guest_id.is_(None)
    conds = [
        Guest.full_name.ilike(pat, escape="\\"), Guest.email.ilike(pat, escape="\\"),
        and_(no_profile, User.full_name.ilike(pat, escape="\\")),
        and_(no_profile, User.email.ilike(pat, escape="\\")),
        Room.room_number.ilike(pat, escape="\\"),
    ]
    if phone := phone_pattern(term):
        conds += [only_digits(Guest.phone).like(phone), only_digits(Booking.phone_number).like(phone)]
    if (booking_id := booking_id_in(term)) is not None:
        conds.append(Booking.id == booking_id)
    return conds
