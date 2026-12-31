"""
guest_display.py — How guest details are shown to staff.

One place decides which name/contact a booking shows and how PII is masked,
so the bookings list, booking edits and the guest directory always agree.
"""

from __future__ import annotations

from app.schemas.admin import BookingResponse, GuestSummary

LEGACY_MANUAL_PREFIX = "Manual booking for guest: "
MASK = "••••"


def mask_id(value: str | None) -> str | None:
    """'29801011234567' → '•••• 4567'. Short values are fully masked."""
    value = (value or "").strip()
    if not value:
        return None
    return f"{MASK} {value[-4:]}" if len(value) > 4 else MASK


def parse_legacy_manual(special_requests: str | None) -> tuple[str, str, str] | None:
    """(name, email, phone) from the pre-guests-table pipe format, if present."""
    if not special_requests or not special_requests.startswith(LEGACY_MANUAL_PREFIX):
        return None
    parts = special_requests[len(LEGACY_MANUAL_PREFIX):].split("|") + ["", ""]
    return parts[0].strip(), parts[1].strip(), parts[2].strip()


def booking_response(b) -> BookingResponse:
    """Build the admin BookingResponse from a Booking (guest and user loaded).

    Source of truth, in order: the linked guest profile; the legacy pipe-encoded
    text (bookings not yet linked); the booking's account.
    """
    guest = getattr(b, "guest", None)
    legacy = parse_legacy_manual(getattr(b, "special_requests", None))
    user = getattr(b, "user", None)

    if guest is not None:
        name, email, phone = guest.full_name, guest.email, guest.phone or getattr(b, "phone_number", None)
        university_id = guest.university_id or getattr(b, "university_id", None)
        national_id = guest.national_id or getattr(b, "national_id", None)
    else:
        if legacy is not None:
            name, email, phone = legacy
        else:
            name = getattr(user, "full_name", "") if user is not None else ""
            email = getattr(user, "email", None) if user is not None else None
            phone = getattr(b, "phone_number", None)
        university_id = getattr(b, "university_id", None)
        national_id = getattr(b, "national_id", None)

    return BookingResponse(
        id=b.id,
        guest_id=getattr(b, "guest_id", None),
        guest_name=name or f"user_id:{b.user_id}",
        guest_flags=list(getattr(guest, "flags", None) or []),
        guest_email=email or None,
        guest_phone=phone or None,
        university_id=university_id or None,
        national_id_masked=mask_id(national_id),
        room_id=b.room_id,
        start_date=str(b.check_in),
        end_date=str(b.check_out),
        status=b.status,
        total_price=getattr(b, "total_price", None),
    )


def guest_summary(stats) -> GuestSummary:
    """GuestSummary from a guest_repo.GuestStats row."""
    g = stats.guest
    return GuestSummary(
        id=g.id,
        full_name=g.full_name,
        email=g.email,
        phone=g.phone,
        university_id=g.university_id,
        national_id_masked=mask_id(g.national_id),
        nationality=g.nationality,
        flags=list(g.flags or []),
        do_not_rent_reason=g.do_not_rent_reason,
        stays=stats.stays,
        nights=stats.nights,
        spent=float(stats.spent),
        last_visit=str(stats.last_visit) if stats.last_visit else None,
        confirmed=stats.confirmed,
        pending=stats.pending,
        cancelled=stats.cancelled,
        no_shows=stats.no_shows,
    )
