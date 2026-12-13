"""
admin_routes.py — Admin dashboard endpoints.

Every route requires a valid JWT for a user with role == "admin"
(get_current_staff, at router level), and each route also requires the
permission it needs (app.core.permissions). Guests get 403 NOT_STAFF,
anonymous callers get 401. These routes expose guest PII (phone numbers,
national IDs), so the guard must never be removed.

Routes (all prefixed with /api/admin by main.py):
  GET   /rooms, POST /rooms, PATCH/DELETE /rooms/{id}
  GET   /bookings, POST /bookings/manual, PATCH /bookings/{id}, PATCH /bookings/{id}/status
  GET   /guests, GET /guests/{id}, POST /guests/{id}/reveal-pii
"""

import logging
from datetime import date as _date
from typing import Literal

from fastapi import APIRouter, Depends, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.deps import get_db
from app.api.v1.auth import get_current_staff, require
from app.core.permissions import Perm
from app.models.user import User
from app.repositories.admin_repo import AdminRepository
from app.repositories.guest_repo import GuestRepository, clean
from app.services.booking_service import can_transition
from app.services.guest_display import booking_response, guest_summary, parse_legacy_manual
from app.schemas.admin import (
    BookingResponse,
    BookingStatusUpdate,
    BookingUpdate,
    GuestDetail,
    GuestPage,
    GuestPII,
    GuestSort,
    GuestTotals,
    ManualBookingCreate,
    RoomCreate,
    RoomResponse,
    RoomUpdate,
)

router = APIRouter(dependencies=[Depends(get_current_staff)])

# PII reveals are recorded here until the audit log (roadmap item 6) exists.
# Uvicorn only configures its own loggers, so give this one a handler or INFO is dropped.
audit_log = logging.getLogger("app.audit")
if not audit_log.handlers:
    _handler = logging.StreamHandler()
    _handler.setFormatter(logging.Formatter("%(asctime)s AUDIT %(message)s"))
    audit_log.addHandler(_handler)
    audit_log.setLevel(logging.INFO)
    audit_log.propagate = False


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


async def _update_guest_of(session: AsyncSession, booking, fields: dict) -> None:
    """Apply edited guest details to the booking's guest profile.

    The profile is shared by all of that guest's bookings. A booking without a
    profile (created before the guests table) gets one, seeded from what it had.
    """
    guests = GuestRepository(session)
    if booking.guest_id is not None:
        guest = await guests.get(booking.guest_id)
        guests.apply(guest, fields)
        await session.flush()
        return
    legacy = parse_legacy_manual(booking.special_requests)
    user = getattr(booking, "user", None)
    base_name, base_email, base_phone = legacy if legacy else (
        getattr(user, "full_name", None), getattr(user, "email", None), booking.phone_number
    )
    guest = await guests.find_or_create(
        full_name=fields.get("full_name") or base_name or "Unknown guest",
        email=fields.get("email") or base_email,
        phone=fields.get("phone") or base_phone,
        university_id=fields.get("university_id") or booking.university_id,
        national_id=fields.get("national_id") or booking.national_id,
        user_id=None if legacy else booking.user_id,
    )
    booking.guest_id = guest.id
    await session.flush()


# ---------------------------------------------------------------------------
# GET /admin/rooms
# ---------------------------------------------------------------------------

@router.get("/rooms", response_model=list[RoomResponse], dependencies=[Depends(require(Perm.ROOMS_VIEW))])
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

@router.get("/bookings", response_model=list[BookingResponse], dependencies=[Depends(require(Perm.BOOKINGS_VIEW))])
async def get_all_bookings(
    skip: int = 0,
    limit: int = 100,
    session: AsyncSession = Depends(get_db),
) -> list[BookingResponse]:
    repo = AdminRepository(session)
    bookings = await repo.get_all_bookings(skip=skip, limit=limit)

    return [booking_response(b) for b in bookings]


# ---------------------------------------------------------------------------
# POST /admin/rooms
# ---------------------------------------------------------------------------

@router.post("/rooms", response_model=RoomResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(require(Perm.ROOMS_MANAGE))])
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

@router.patch("/rooms/{room_id}", response_model=RoomResponse, dependencies=[Depends(require(Perm.ROOMS_MANAGE))])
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

@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT, dependencies=[Depends(require(Perm.ROOMS_MANAGE))])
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

@router.post("/bookings/manual", response_model=BookingResponse, status_code=status.HTTP_201_CREATED, dependencies=[Depends(require(Perm.BOOKINGS_CREATE))])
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

    try:
        guest = await GuestRepository(session).find_or_create(
            full_name=booking.guest_name,
            email=booking.guest_email,
            phone=booking.guest_phone,
            university_id=booking.university_id,
            national_id=booking.national_id,
        )
        new_booking = await repo.create_manual_booking({
            "user_id": admin_id,
            "guest_id": guest.id,
            "room_id": booking.room_id,
            "check_in": check_in,
            "check_out": check_out,
            "total_price": 0.0,
            "status": "confirmed",
            # Per-booking copies, as the guest site stores them.
            "phone_number": clean(booking.guest_phone),
            "university_id": clean(booking.university_id),
            "national_id": clean(booking.national_id),
        })
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc, room_id=booking.room_id)

    return booking_response(await repo.get_booking_with_user(new_booking.id))


# ---------------------------------------------------------------------------
# PATCH /admin/bookings/{booking_id}/status
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# PATCH /admin/bookings/{booking_id}  — edit booking details
# ---------------------------------------------------------------------------

@router.patch("/bookings/{booking_id}", response_model=BookingResponse, dependencies=[Depends(require(Perm.BOOKINGS_EDIT))])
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

    guest_fields = {
        "full_name": payload.guest_name,
        "email": payload.guest_email,
        "phone": payload.guest_phone,
        "university_id": payload.university_id,
        "national_id": payload.national_id,
    }
    if any(v is not None for v in guest_fields.values()):
        await _update_guest_of(session, updated, guest_fields)

    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    return booking_response(await repo.get_booking_with_user(booking_id))


@router.patch("/bookings/{booking_id}/status", response_model=BookingResponse, dependencies=[Depends(require(Perm.BOOKINGS_STATUS))])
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

    return booking_response(updated)


# ---------------------------------------------------------------------------
# GUESTS — directory, profile, PII reveal
# ---------------------------------------------------------------------------

@router.get("/guests", response_model=GuestPage, dependencies=[Depends(require(Perm.GUESTS_VIEW))])
async def list_guests(
    q: str | None = Query(default=None, max_length=100, description="Name, e-mail, phone, university ID, or exact national ID"),
    sort: GuestSort = "last_visit",
    order: Literal["asc", "desc"] = "desc",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    session: AsyncSession = Depends(get_db),
) -> GuestPage:
    repo = GuestRepository(session)
    rows, total = await repo.search(q=q, sort=sort, descending=order == "desc", page=page, page_size=page_size)
    totals = await repo.totals()
    return GuestPage(
        items=[guest_summary(r) for r in rows],
        total=total,
        page=page,
        page_size=page_size,
        totals=GuestTotals(guests=totals["guests"], stays=totals["stays"], revenue=float(totals["revenue"])),
    )


@router.get("/guests/{guest_id}", response_model=GuestDetail, dependencies=[Depends(require(Perm.GUESTS_VIEW))])
async def get_guest(guest_id: int, session: AsyncSession = Depends(get_db)) -> GuestDetail:
    repo = GuestRepository(session)
    stats = await repo.stats_for(guest_id)
    if stats is None:
        raise errors.guest_not_found(guest_id)
    guest = await repo.get_with_bookings(guest_id)
    for b in guest.bookings:
        b.guest = guest  # avoid a lazy load per booking
    bookings = sorted(guest.bookings, key=lambda b: (b.check_in, b.id), reverse=True)
    return GuestDetail(
        **guest_summary(stats).model_dump(),
        notes=guest.notes,
        bookings=[booking_response(b) for b in bookings],
    )


@router.post("/guests/{guest_id}/reveal-pii", response_model=GuestPII)
async def reveal_guest_pii(
    guest_id: int,
    request: Request,
    admin=Depends(require(Perm.GUESTS_VIEW_PII)),
    session: AsyncSession = Depends(get_db),
) -> GuestPII:
    """Unmasked national ID, for roles with guests.view_pii."""
    guest = await GuestRepository(session).get(guest_id)
    if guest is None:
        raise errors.guest_not_found(guest_id)
    audit_log.info(
        "pii_reveal guest_id=%s by_user_id=%s ip=%s",
        guest_id, admin.id, request.client.host if request.client else "-",
    )
    return GuestPII(national_id=guest.national_id, university_id=guest.university_id)
