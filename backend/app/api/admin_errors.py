"""
admin_errors.py — Consistent error responses for the /api/admin dashboard routes.

Every 4xx from these routes has the shape
    {"detail": {"error_code": "<MACHINE_CODE>", "message": "<sentence for staff>"}}
so the dashboard can show `message` as-is and branch on `error_code`.

Database constraint violations are mapped by constraint *name*, not blanket-
mapped: an IntegrityError can mean a double booking, a bad date range, a
missing room, or a duplicate room number, and each needs a different answer.
"""

from __future__ import annotations

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError

# Constraint names, from the Alembic migrations.
OVERLAP = "bookings_no_overlap"            # d5e6f7a8b9c0 exclusion constraint
BLOCK_OVERLAP = "room_blocks_no_overlap"   # d1e2f3a4b5c6 exclusion constraint
BLOCK_DATES_VALID = "ck_room_blocks_dates"
DATES_VALID = "bookings_dates_valid"       # d5e6f7a8b9c0 CHECK (check_out > check_in)
ROOM_FK = "bookings_room_id_fkey"          # a1b2c3d4e5f6 bookings.room_id → rooms.id
PAYMOB_REFERENCE = "uq_payments_paymob_reference"  # b5c6d7e8f9a0
ROOM_NUMBER_UNIQUE = "ix_rooms_room_number"  # a1b2c3d4e5f6 unique index


def api_error(status_code: int, error_code: str, message: str) -> HTTPException:
    return HTTPException(status_code=status_code, detail={"error_code": error_code, "message": message})


def booking_not_found(booking_id: int) -> HTTPException:
    return api_error(status.HTTP_404_NOT_FOUND, "BOOKING_NOT_FOUND", f"Booking #{booking_id} was not found.")


def use_front_desk_action(target: str) -> HTTPException:
    action = {"checked_in": "check-in", "checked_out": "check-out", "no_show": "no-show"}.get(target, target)
    return api_error(
        status.HTTP_422_UNPROCESSABLE_ENTITY, "USE_FRONT_DESK_ACTION",
        f"Use the front desk {action} action for this; it checks the dates and the room first.",
    )


def room_blocked(block, room_number: str | None = None) -> HTTPException:
    """A booking would land on dates a room is blocked."""
    room = f"Room {room_number}" if room_number else "The room"
    return api_error(
        status.HTTP_409_CONFLICT, "ROOM_BLOCKED",
        f"{room} is blocked from {block.start_date:%d %b} until {block.end_date:%d %b} ({block.reason}).",
    )


def room_not_found(room_id: int) -> HTTPException:
    return api_error(status.HTTP_404_NOT_FOUND, "ROOM_NOT_FOUND", f"Room #{room_id} was not found.")


def guest_not_found(guest_id: int) -> HTTPException:
    return api_error(status.HTTP_404_NOT_FOUND, "GUEST_NOT_FOUND", f"Guest #{guest_id} was not found.")


def do_not_rent(name: str, reason: str | None) -> HTTPException:
    return api_error(
        status.HTTP_409_CONFLICT, "DO_NOT_RENT",
        f"{name} is marked “do not rent” ({reason or 'no reason given'}). A manager can clear this on the guest's profile.",
    )


def message_not_found(message_id: int) -> HTTPException:
    return api_error(status.HTTP_404_NOT_FOUND, "MESSAGE_NOT_FOUND", f"Message #{message_id} was not found.")


def invalid_date(field: str) -> HTTPException:
    return api_error(
        status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE", f"{field} must be a date in YYYY-MM-DD format."
    )


def invalid_date_range() -> HTTPException:
    return api_error(
        status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE_RANGE", "The check-out date must be after the check-in date."
    )


def booking_overlap() -> HTTPException:
    return api_error(
        status.HTTP_409_CONFLICT, "BOOKING_OVERLAP", "The room already has an active booking on those dates."
    )


def room_number_taken(room_number: str | None) -> HTTPException:
    label = f"'{room_number}'" if room_number else "that number"
    return api_error(status.HTTP_409_CONFLICT, "ROOM_NUMBER_TAKEN", f"A room numbered {label} already exists.")


def constraint_name(exc: IntegrityError) -> str | None:
    """Name of the violated constraint, from the driver error (asyncpg), if known."""
    for err in (getattr(exc.orig, "__cause__", None), exc.orig):
        name = getattr(err, "constraint_name", None)
        if name:
            return name
    text = str(exc.orig)
    for known in (OVERLAP, DATES_VALID, ROOM_FK, ROOM_NUMBER_UNIQUE):
        if known in text:
            return known
    return None


def from_integrity_error(exc: IntegrityError, *, room_id: int | None = None, room_number: str | None = None) -> HTTPException:
    """Translate a constraint violation into the specific error staff should see."""
    name = constraint_name(exc)
    if name == OVERLAP:
        return booking_overlap()
    if name == BLOCK_OVERLAP:
        return api_error(status.HTTP_409_CONFLICT, "BLOCK_OVERLAP", "The room is already blocked on some of those dates.")
    if name == BLOCK_DATES_VALID:
        return invalid_date_range()
    if name == DATES_VALID:
        return invalid_date_range()
    if name == ROOM_FK:
        return room_not_found(room_id) if room_id is not None else api_error(
            status.HTTP_404_NOT_FOUND, "ROOM_NOT_FOUND", "That room was not found."
        )
    if name == PAYMOB_REFERENCE:
        return api_error(status.HTTP_409_CONFLICT, "REFERENCE_USED", "That Paymob transaction is already recorded.")
    if name == ROOM_NUMBER_UNIQUE:
        return room_number_taken(room_number)
    return api_error(
        status.HTTP_409_CONFLICT, "CONFLICT", "The change conflicts with existing data. Refresh and try again."
    )
