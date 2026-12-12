"""
admin_routes.py — Admin dashboard endpoints.

Every route requires a valid JWT for a user with role == "admin"
(enforced once, at router level, via get_current_admin). Guests get 403,
anonymous callers get 401. These routes expose guest PII (phone numbers,
national IDs), so the guard must never be removed.

Routes (all prefixed with /api/admin by main.py):
  GET  /admin/bookings          → list all bookings (paginated)
  POST /admin/rooms             → create a new room
  POST /admin/bookings/manual   → create a booking on behalf of a guest
"""

from datetime import date as _date

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.deps import get_db
from app.api.v1.auth import get_current_admin
from app.models.user import User
from app.repositories.admin_repo import AdminRepository
from app.services.booking_service import can_transition
from app.schemas.admin import (
    BookingResponse,
    BookingStatusUpdate,
    BookingUpdate,
    ManualBookingCreate,
    RoomCreate,
    RoomResponse,
    RoomUpdate,
)

router = APIRouter(dependencies=[Depends(get_current_admin)])


def _encode_guest(name: str, email: str | None, phone: str | None) -> str:
    """Encode guest contact info into the special_requests field."""
    return f"Manual booking for guest: {name}|{email or ''}|{phone or ''}"


def _parse_guest(special_requests: str | None, user=None) -> tuple[str, str, str]:
    """Return (name, email, phone) from special_requests. Backward-compatible."""
    prefix = "Manual booking for guest: "
    if special_requests and special_requests.startswith(prefix):
        rest = special_requests[len(prefix):]
        parts = rest.split("|")
        name  = parts[0] if len(parts) > 0 else ""
        email = parts[1] if len(parts) > 1 else ""
        phone = parts[2] if len(parts) > 2 else ""
        return name, email, phone
    if user:
        return user.full_name, "", ""
    return "", "", ""


async def _get_any_admin_id(session: AsyncSession) -> int:
    """Return the id of the first admin user in the DB (used as proxy owner)."""
    result = await session.execute(
        select(User.id).where(User.role == "admin").limit(1)
    )
    row = result.scalar_one_or_none()
    if row is None:
        raise errors.api_error(
            status.HTTP_500_INTERNAL_SERVER_ERROR,
            "NO_ADMIN_ACCOUNT",
            "No admin account exists yet. Run: python -m scripts.create_admin --email <email>",
        )
    return row


def _parse_date(value: str, field: str) -> _date:
    try:
        return _date.fromisoformat(value)
    except ValueError:
        raise errors.invalid_date(field)


# ---------------------------------------------------------------------------
# GET /admin/rooms
# ---------------------------------------------------------------------------

@router.get("/rooms", response_model=list[RoomResponse])
async def get_all_rooms(
    skip: int = 0,
    limit: int = 200,
    session: AsyncSession = Depends(get_db),
) -> list[RoomResponse]:
    repo = AdminRepository(session)
    rooms = await repo.get_all_rooms(skip=skip, limit=limit)
    return [
        RoomResponse(
            id=r.id,
            room_number=r.room_number,
            type=r.room_type,
            price_per_night=float(r.price_per_night),
        )
        for r in rooms
    ]


# ---------------------------------------------------------------------------
# GET /admin/bookings
# ---------------------------------------------------------------------------

@router.get("/bookings", response_model=list[BookingResponse])
async def get_all_bookings(
    skip: int = 0,
    limit: int = 100,
    session: AsyncSession = Depends(get_db),
) -> list[BookingResponse]:
    repo = AdminRepository(session)
    bookings = await repo.get_all_bookings(skip=skip, limit=limit)

    results = []
    for b in bookings:
        name, email, phone = _parse_guest(b.special_requests, b.user)
        if not name:
            name = f"user_id:{b.user_id}"
        results.append(
            BookingResponse(
                id=b.id,
                guest_name=name,
                guest_email=email or None,
                guest_phone=phone or None,
                room_id=b.room_id,
                start_date=str(b.check_in),
                end_date=str(b.check_out),
                status=b.status,
            )
        )
    return results


# ---------------------------------------------------------------------------
# POST /admin/rooms
# ---------------------------------------------------------------------------

@router.post("/rooms", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
async def create_room(
    room: RoomCreate,
    session: AsyncSession = Depends(get_db),
) -> RoomResponse:
    repo = AdminRepository(session)

    room_data = {
        "room_number": room.room_number,
        "room_type": room.type,
        "price_per_night": room.price_per_night,
    }

    try:
        new_room = await repo.create_room(room_data)
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc, room_number=room.room_number)
    await session.refresh(new_room)

    return RoomResponse(
        id=new_room.id,
        room_number=new_room.room_number,
        type=new_room.room_type,
        price_per_night=float(new_room.price_per_night),
    )


# ---------------------------------------------------------------------------
# PATCH /admin/rooms/{room_id}  — edit room details
# ---------------------------------------------------------------------------

@router.patch("/rooms/{room_id}", response_model=RoomResponse)
async def update_room(
    room_id: int,
    payload: RoomUpdate,
    session: AsyncSession = Depends(get_db),
) -> RoomResponse:
    repo = AdminRepository(session)
    fields: dict = {}
    if payload.room_number is not None:
        fields["room_number"] = payload.room_number
    if payload.type is not None:
        fields["room_type"] = payload.type
    if payload.price_per_night is not None:  # > 0 is enforced by RoomUpdate
        fields["price_per_night"] = payload.price_per_night

    try:
        updated = await repo.update_room(room_id, fields)
        if updated is None:
            raise errors.room_not_found(room_id)
        await session.commit()
    except IntegrityError as exc:
        # e.g. renaming to a room number that is already used
        await session.rollback()
        raise errors.from_integrity_error(exc, room_number=payload.room_number)
    await session.refresh(updated)
    return RoomResponse(
        id=updated.id,
        room_number=updated.room_number,
        type=updated.room_type,
        price_per_night=float(updated.price_per_night),
    )


# ---------------------------------------------------------------------------
# DELETE /admin/rooms/{room_id}  — soft-delete room
# ---------------------------------------------------------------------------

@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_room(
    room_id: int,
    session: AsyncSession = Depends(get_db),
) -> None:
    repo = AdminRepository(session)
    deleted = await repo.soft_delete_room(room_id)
    if deleted is None:
        raise errors.room_not_found(room_id)
    await session.commit()


# ---------------------------------------------------------------------------
# POST /admin/bookings/manual
# ---------------------------------------------------------------------------

@router.post("/bookings/manual", response_model=BookingResponse, status_code=status.HTTP_201_CREATED)
async def create_manual_booking(
    booking: ManualBookingCreate,
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    check_in = _parse_date(booking.start_date, "start_date")
    check_out = _parse_date(booking.end_date, "end_date")
    if check_out <= check_in:
        raise errors.invalid_date_range()

    repo = AdminRepository(session)
    room = await repo.get_room(booking.room_id)
    if room is None or not room.is_active:
        raise errors.room_not_found(booking.room_id)

    admin_id = await _get_any_admin_id(session)

    booking_data = {
        "user_id": admin_id,
        "room_id": booking.room_id,
        "check_in": check_in,
        "check_out": check_out,
        "total_price": 0.0,
        "status": "confirmed",
        "special_requests": _encode_guest(booking.guest_name, booking.guest_email, booking.guest_phone),
    }

    try:
        new_booking = await repo.create_manual_booking(booking_data)
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc, room_id=booking.room_id)

    return BookingResponse(
        id=new_booking.id,
        guest_name=booking.guest_name,
        guest_email=booking.guest_email or None,
        guest_phone=booking.guest_phone or None,
        room_id=new_booking.room_id,
        start_date=str(new_booking.check_in),
        end_date=str(new_booking.check_out),
        status=new_booking.status,
    )


# ---------------------------------------------------------------------------
# PATCH /admin/bookings/{booking_id}/status
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# PATCH /admin/bookings/{booking_id}  — edit booking details
# ---------------------------------------------------------------------------

@router.patch("/bookings/{booking_id}", response_model=BookingResponse)
async def update_booking(
    booking_id: int,
    payload: BookingUpdate,
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    repo = AdminRepository(session)
    fields: dict = {}

    if payload.start_date is not None:
        fields["check_in"] = _parse_date(payload.start_date, "start_date")
    if payload.end_date is not None:
        fields["check_out"] = _parse_date(payload.end_date, "end_date")

    if fields:
        # Validate the resulting range (one side may be unchanged) before writing.
        current = await repo.get_booking_with_user(booking_id)
        if current is None:
            raise errors.booking_not_found(booking_id)
        if fields.get("check_out", current.check_out) <= fields.get("check_in", current.check_in):
            raise errors.invalid_date_range()

    try:
        updated = await repo.update_booking(booking_id, fields)
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    if updated is None:
        raise errors.booking_not_found(booking_id)

    # Update guest contact info in special_requests if any field changed
    if payload.guest_name is not None or payload.guest_email is not None or payload.guest_phone is not None:
        cur_name, cur_email, cur_phone = _parse_guest(updated.special_requests, getattr(updated, "user", None))
        new_name  = payload.guest_name  if payload.guest_name  is not None else cur_name
        new_email = payload.guest_email if payload.guest_email is not None else cur_email
        new_phone = payload.guest_phone if payload.guest_phone is not None else cur_phone
        updated.special_requests = _encode_guest(new_name, new_email, new_phone)
        await session.flush()

    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    updated = await repo.get_booking_with_user(booking_id)

    name, email, phone = _parse_guest(updated.special_requests, getattr(updated, "user", None))
    if not name:
        name = f"user_id:{updated.user_id}"

    return BookingResponse(
        id=updated.id,
        guest_name=name,
        guest_email=email or None,
        guest_phone=phone or None,
        room_id=updated.room_id,
        start_date=str(updated.check_in),
        end_date=str(updated.check_out),
        status=updated.status,
    )


@router.patch("/bookings/{booking_id}/status", response_model=BookingResponse)
async def update_booking_status(
    booking_id: int,
    payload: BookingStatusUpdate,
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    # payload.status is already one of the known statuses (Literal in the schema).
    repo = AdminRepository(session)
    current = await repo.get_booking_with_user(booking_id)
    if current is None:
        raise errors.booking_not_found(booking_id)
    if current.status != payload.status and not can_transition(current.status, payload.status):
        raise errors.api_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "ILLEGAL_STATE_TRANSITION",
            f"A {current.status} booking cannot be changed to {payload.status}.",
        )

    try:
        updated = await repo.update_booking_status(booking_id, payload.status)
        await session.commit()
    except IntegrityError as exc:
        # e.g. re-activating a booking whose dates were taken in the meantime
        await session.rollback()
        raise errors.from_integrity_error(exc)

    name, email, phone = _parse_guest(updated.special_requests, getattr(updated, "user", None))
    if not name:
        name = f"user_id:{updated.user_id}"

    return BookingResponse(
        id=updated.id,
        guest_name=name,
        guest_email=email or None,
        guest_phone=phone or None,
        room_id=updated.room_id,
        start_date=str(updated.check_in),
        end_date=str(updated.check_out),
        status=updated.status,
    )
