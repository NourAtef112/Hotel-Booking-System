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
  GET   /messages, PATCH /messages/{id}
"""

from datetime import date as _date
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Query, Request, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api import admin_errors as errors
from app.api.deps import get_db
from app.api.v1.auth import get_current_staff, require
from app.core.clock import local_today
from app.core.permissions import Perm
from app.models.models import Booking, ContactMessage, Guest, Room
from app.models.user import User
from app.repositories.admin_repo import AdminRepository
from app.repositories.guest_repo import GuestRepository, clean
from app.services import audit_service as audit
from app.services import saved_forms
from app.services import guest_messages, guest_profiles as profiles
from app.services import room_blocks as rb
from app.services.booking_service import FRONT_DESK_STATUSES, can_transition
from app.services.pricing import price_for_dates, stay_price
from app.services.stats import booking_counts
from app.services.guest_display import booking_response, guest_summary, parse_legacy_manual
from app.schemas.contact import ContactMessageResponse, ContactMessageUpdate
from app.schemas.admin import (
    BookingPage,
    BookingResponse,
    BookingSort,
    BookingStatus,
    BookingStatusUpdate,
    BookingUpdate,
    GuestDetail,
    GuestFlag,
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



def _parse_date(value: str, field: str) -> _date:
    try:
        return _date.fromisoformat(value)
    except ValueError:
        raise errors.invalid_date(field)


# Bookings whose stay is over (or never happened): their dates and room are history.
LOCKED_STATUSES = frozenset({"checked_out", "completed", "cancelled", "rejected", "no_show"})


async def _check_stay_change(session: AsyncSession, booking, fields: dict) -> None:
    """Which date/room changes a booking allows, given where the guest is."""
    changed = {
        k for k, cur in (("check_in", booking.check_in), ("check_out", booking.check_out), ("room_id", booking.room_id))
        if k in fields and fields[k] != cur
    }
    if not changed:
        return
    if booking.status in LOCKED_STATUSES:
        raise errors.api_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY, "BOOKING_LOCKED",
            f"A {booking.status.replace('_', '-')} booking's dates and room can't be changed.",
        )
    if booking.status == "checked_in":
        if changed - {"check_out"}:
            raise errors.api_error(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "STAY_STARTED",
                "The guest is already checked in: only the departure date can change.",
            )
        if fields["check_out"] < await local_today(session):
            raise errors.api_error(
                status.HTTP_422_UNPROCESSABLE_ENTITY, "INVALID_DATE_RANGE",
                "The departure can't be in the past. To end the stay now, check the guest out.",
            )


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
            hk_status=r.hk_status,
            availability=r.availability,
            availability_reason=r.availability_reason,
        )
        for r in rooms
    ]


# ---------------------------------------------------------------------------
# GET /admin/bookings
# ---------------------------------------------------------------------------

@router.get("/bookings", response_model=BookingPage, dependencies=[Depends(require(Perm.BOOKINGS_VIEW))])
async def list_bookings(
    booking_status: list[BookingStatus] = Query(default=[], alias="status", description="Repeat for several"),
    room_id: int | None = Query(default=None),
    q: str | None = Query(default=None, max_length=100, description="Booking id, guest name, e-mail, phone or room"),
    date_from: _date | None = Query(default=None, description="Arriving on or after"),
    date_to: _date | None = Query(default=None, description="Arriving on or before"),
    sort: BookingSort = "created",
    order: Literal["asc", "desc"] = "desc",
    page: int = Query(default=1, ge=1, le=100_000),
    page_size: int = Query(default=25, ge=1, le=200),
    session: AsyncSession = Depends(get_db),
) -> BookingPage:
    items, total = await AdminRepository(session).list_bookings(
        statuses=booking_status, room_id=room_id, q=q, date_from=date_from, date_to=date_to,
        sort=sort, descending=order == "desc", page=page, page_size=page_size,
    )
    return BookingPage(items=[booking_response(b) for b in items], total=total, page=page, page_size=page_size,
                       counts=await booking_counts(session))


# ---------------------------------------------------------------------------
# POST /admin/rooms
# ---------------------------------------------------------------------------

# ---------------------------------------------------------------------------
# GET /admin/bookings/calendar  — every booking that touches a date window
# ---------------------------------------------------------------------------

CALENDAR_MAX_DAYS = 92
# Cancelled, rejected and no-show bookings don't hold the room, so the chart leaves them out.
CALENDAR_STATUSES = ("pending", "confirmed", "checked_in", "checked_out", "completed")


@router.get("/bookings/calendar", response_model=list[BookingResponse],
            dependencies=[Depends(require(Perm.BOOKINGS_VIEW))])
async def calendar_bookings(
    date_from: _date = Query(description="First day shown (YYYY-MM-DD)"),
    date_to: _date = Query(description="Day after the last day shown (YYYY-MM-DD)"),
    session: AsyncSession = Depends(get_db),
) -> list[BookingResponse]:
    if date_to <= date_from:
        raise errors.invalid_date_range()
    if (date_to - date_from).days > CALENDAR_MAX_DAYS:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "RANGE_TOO_LONG",
                               f"Show at most {CALENDAR_MAX_DAYS} days at a time.")
    rows = (await session.execute(
        select(Booking)
        .where(Booking.check_in < date_to, Booking.check_out > date_from, Booking.status.in_(CALENDAR_STATUSES))
        .options(selectinload(Booking.user), selectinload(Booking.guest))
        .order_by(Booking.room_id, Booking.check_in)
    )).scalars().all()
    return [booking_response(b) for b in rows]


# After /bookings/calendar, so "calendar" is never read as an id.
@router.get("/bookings/{booking_id}", response_model=BookingResponse,
            dependencies=[Depends(require(Perm.BOOKINGS_VIEW))])
async def get_booking(booking_id: int, session: AsyncSession = Depends(get_db)) -> BookingResponse:
    booking = await AdminRepository(session).get_booking_with_user(booking_id)
    if booking is None:
        raise errors.booking_not_found(booking_id)
    return booking_response(booking)


@router.post("/rooms", response_model=RoomResponse, status_code=status.HTTP_201_CREATED)
async def create_room(
    room: RoomCreate,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_MANAGE)),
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
        audit.record(session, actor_id=actor.id, action="room.create", entity="room", entity_id=new_room.id,
                     after=audit.room_snapshot(new_room), request=request)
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
        hk_status=new_room.hk_status,
        availability=new_room.availability,
        availability_reason=new_room.availability_reason,
    )


# ---------------------------------------------------------------------------
# PATCH /admin/rooms/{room_id}  — edit room details
# ---------------------------------------------------------------------------

@router.patch("/rooms/{room_id}", response_model=RoomResponse)
async def update_room(
    room_id: int,
    payload: RoomUpdate,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_MANAGE)),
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

    current = await repo.get_room(room_id)
    if current is None:
        raise errors.room_not_found(room_id)
    before = audit.room_snapshot(current)
    try:
        updated = await repo.update_room(room_id, fields)
        if updated is None:
            raise errors.room_not_found(room_id)
        audit.record(session, actor_id=actor.id, action="room.update", entity="room", entity_id=room_id,
                     before=before, after=audit.room_snapshot(updated), request=request)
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
        hk_status=updated.hk_status,
        availability=updated.availability,
        availability_reason=updated.availability_reason,
    )


# ---------------------------------------------------------------------------
# DELETE /admin/rooms/{room_id}  — soft-delete room
# ---------------------------------------------------------------------------

@router.delete("/rooms/{room_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_room(
    room_id: int,
    request: Request,
    actor: User = Depends(require(Perm.ROOMS_MANAGE)),
    session: AsyncSession = Depends(get_db),
) -> None:
    repo = AdminRepository(session)
    current = await repo.get_room(room_id)
    if current is None:
        raise errors.room_not_found(room_id)
    before = audit.room_snapshot(current)
    deleted = await repo.soft_delete_room(room_id)
    audit.record(session, actor_id=actor.id, action="room.delete", entity="room", entity_id=room_id,
                 before=before, after=audit.room_snapshot(deleted), request=request)
    await session.commit()


# ---------------------------------------------------------------------------
# POST /admin/bookings/manual
# ---------------------------------------------------------------------------

@router.post("/bookings/manual", response_model=BookingResponse, status_code=status.HTTP_201_CREATED)
async def create_manual_booking(
    booking: ManualBookingCreate,
    request: Request,
    tasks: BackgroundTasks,
    actor: User = Depends(require(Perm.BOOKINGS_CREATE)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    check_in = _parse_date(booking.start_date, "start_date")
    check_out = _parse_date(booking.end_date, "end_date")
    if check_out <= check_in:
        raise errors.invalid_date_range()

    repo = AdminRepository(session)
    made = await saved_forms.made(session, "booking", booking.request_id, actor.id)
    if made is not None:
        existing = await repo.get_booking_with_user(made)
        if existing is None:
            raise errors.booking_not_found(made)
        return booking_response(existing)
    room = await repo.get_room(booking.room_id)
    if room is None or not room.is_active:
        raise errors.room_not_found(booking.room_id)
    try:
        await rb.ensure_not_blocked(session, room.id, check_in, check_out)
    except rb.RoomBlockedError as exc:
        raise errors.room_blocked(exc.block, room.room_number)
    await profiles.ensure_person_allowed(
        session, email=booking.guest_email, phone=booking.guest_phone, national_id=booking.national_id)

    try:
        guest = await GuestRepository(session).find_or_create(
            full_name=booking.guest_name,
            email=booking.guest_email,
            phone=booking.guest_phone,
            university_id=booking.university_id,
            national_id=booking.national_id,
        )
        new_booking = await repo.create_manual_booking({
            # The account behind a manual booking is the staff member who entered it.
            "user_id": actor.id,
            "created_by": actor.id,
            "guest_id": guest.id,
            "room_id": booking.room_id,
            "check_in": check_in,
            "check_out": check_out,
            "total_price": stay_price(room.price_per_night, check_in, check_out),
            "status": "confirmed",
            # Per-booking copies, as the guest site stores them.
            "phone_number": clean(booking.guest_phone),
            "university_id": clean(booking.university_id),
            "national_id": clean(booking.national_id),
        })
        created = await repo.get_booking_with_user(new_booking.id)
        audit.record(session, actor_id=actor.id, action="booking.create", entity="booking", entity_id=created.id,
                     after=audit.booking_snapshot(created), request=request)
        saved_forms.remember(session, "booking", booking.request_id, actor.id, created.id)
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc, room_id=booking.room_id)

    response = booking_response(await repo.get_booking_with_user(new_booking.id))
    await guest_messages.booking_changed(session, response.id, tasks)
    return response


# ---------------------------------------------------------------------------
# PATCH /admin/bookings/{booking_id}  — edit booking details
# ---------------------------------------------------------------------------

@router.patch("/bookings/{booking_id}", response_model=BookingResponse)
async def update_booking(
    booking_id: int,
    payload: BookingUpdate,
    request: Request,
    actor: User = Depends(require(Perm.BOOKINGS_EDIT)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    repo = AdminRepository(session)
    fields: dict = {}

    if payload.start_date is not None:
        fields["check_in"] = _parse_date(payload.start_date, "start_date")
    if payload.end_date is not None:
        fields["check_out"] = _parse_date(payload.end_date, "end_date")

    current = await repo.get_booking_with_user(booking_id)
    if current is None:
        raise errors.booking_not_found(booking_id)
    new_rate = None
    if payload.room_id is not None and payload.room_id != current.room_id:
        target = (await session.execute(
            select(Room).where(Room.id == payload.room_id, Room.is_active.is_(True))
        )).scalar_one_or_none()
        if target is None:
            raise errors.room_not_found(payload.room_id)
        fields["room_id"] = payload.room_id
        new_rate = target.price_per_night
    before = audit.booking_snapshot(current)
    # Validate the resulting range (one side may be unchanged) before writing.
    if fields and fields.get("check_out", current.check_out) <= fields.get("check_in", current.check_in):
        raise errors.invalid_date_range()
    await _check_stay_change(session, current, fields)
    if fields.keys() & {"check_in", "check_out", "room_id"}:
        room_id = fields.get("room_id", current.room_id)
        try:
            await rb.ensure_not_blocked(session, room_id,
                                        fields.get("check_in", current.check_in),
                                        fields.get("check_out", current.check_out))
        except rb.RoomBlockedError as exc:
            room = await session.get(Room, room_id)
            raise errors.room_blocked(exc.block, room.room_number if room else None)
        check_in, check_out = fields.get("check_in", current.check_in), fields.get("check_out", current.check_out)
        fields["total_price"] = (stay_price(new_rate, check_in, check_out) if new_rate is not None
                                 else price_for_dates(current, check_in, check_out))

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

    after = audit.booking_snapshot(await repo.get_booking_with_user(booking_id))
    audit.record(session, actor_id=actor.id, action="booking.update", entity="booking", entity_id=booking_id,
                 before=before, after=after, request=request)
    try:
        await session.commit()
    except IntegrityError as exc:
        await session.rollback()
        raise errors.from_integrity_error(exc)
    return booking_response(await repo.get_booking_with_user(booking_id))


@router.patch("/bookings/{booking_id}/status", response_model=BookingResponse)
async def update_booking_status(
    booking_id: int,
    payload: BookingStatusUpdate,
    request: Request,
    tasks: BackgroundTasks,
    actor: User = Depends(require(Perm.BOOKINGS_STATUS)),
    session: AsyncSession = Depends(get_db),
) -> BookingResponse:
    # payload.status is already one of the known statuses (Literal in the schema).
    repo = AdminRepository(session)
    current = await repo.get_booking_with_user(booking_id)
    if current is None:
        raise errors.booking_not_found(booking_id)
    if current.status != payload.status and payload.status in FRONT_DESK_STATUSES:
        raise errors.use_front_desk_action(payload.status)
    if current.status != payload.status and not can_transition(current.status, payload.status):
        raise errors.api_error(
            status.HTTP_422_UNPROCESSABLE_ENTITY,
            "ILLEGAL_STATE_TRANSITION",
            f"A {current.status} booking cannot be changed to {payload.status}.",
        )

    if payload.status == "confirmed" and current.status != "confirmed":
        profiles.refuse_if_flagged(getattr(current, "guest", None))

    before = audit.booking_snapshot(current)
    try:
        updated = await repo.update_booking_status(booking_id, payload.status)
        audit.record(session, actor_id=actor.id, action="booking.status", entity="booking", entity_id=booking_id,
                     before=before, after=audit.booking_snapshot(updated), request=request)
        await session.commit()
    except IntegrityError as exc:
        # e.g. re-activating a booking whose dates were taken in the meantime
        await session.rollback()
        raise errors.from_integrity_error(exc)

    response = booking_response(updated)
    if before["status"] != response.status:
        await guest_messages.booking_changed(session, booking_id, tasks)
    return response


# ---------------------------------------------------------------------------
# GUESTS — directory, profile, PII reveal
# ---------------------------------------------------------------------------

@router.get("/guests", response_model=GuestPage, dependencies=[Depends(require(Perm.GUESTS_VIEW))])
async def list_guests(
    q: str | None = Query(default=None, max_length=100, description="Name, e-mail, phone, university ID, or exact national ID"),
    show: GuestFlag | Literal["duplicates"] | None = Query(
        default=None, description="Only guests with this flag, or sharing an e-mail, phone or ID with another profile"),
    sort: GuestSort = "last_visit",
    order: Literal["asc", "desc"] = "desc",
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=25, ge=1, le=100),
    session: AsyncSession = Depends(get_db),
) -> GuestPage:
    repo = GuestRepository(session)
    only = None if show is None else profiles.shares_details() if show == "duplicates" else Guest.flags.contains([show])
    rows, total = await repo.search(q=q, sort=sort, descending=order == "desc", page=page, page_size=page_size, only=only)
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
    actor: User = Depends(require(Perm.GUESTS_VIEW_PII)),
    session: AsyncSession = Depends(get_db),
) -> GuestPII:
    """Unmasked national ID, for roles with guests.view_pii."""
    guest = await GuestRepository(session).get(guest_id)
    if guest is None:
        raise errors.guest_not_found(guest_id)
    # Records who looked, never the number itself.
    audit.record(session, actor_id=actor.id, action="guest.reveal_pii", entity="guest", entity_id=guest_id,
                 request=request)
    await session.commit()
    return GuestPII(national_id=guest.national_id, university_id=guest.university_id)


# ---------------------------------------------------------------------------
# Contact-form messages
# ---------------------------------------------------------------------------

@router.get("/messages", response_model=list[ContactMessageResponse], dependencies=[Depends(require(Perm.MESSAGES_VIEW))])
async def list_messages(
    skip: int = 0,
    limit: int = 100,
    session: AsyncSession = Depends(get_db),
) -> list[ContactMessageResponse]:
    limit = max(1, min(limit, 500))
    result = await session.execute(
        select(ContactMessage)
        .order_by(ContactMessage.created_at.desc(), ContactMessage.id.desc())
        .offset(max(skip, 0))
        .limit(limit)
    )
    return [ContactMessageResponse.model_validate(m) for m in result.scalars().all()]


@router.patch("/messages/{message_id}", response_model=ContactMessageResponse)
async def update_message(
    message_id: int,
    body: ContactMessageUpdate,
    request: Request,
    actor: User = Depends(require(Perm.MESSAGES_MANAGE)),
    session: AsyncSession = Depends(get_db),
) -> ContactMessageResponse:
    message = await session.get(ContactMessage, message_id)
    if message is None:
        raise errors.message_not_found(message_id)
    if message.is_read != body.is_read:
        audit.record(session, actor_id=actor.id, action="message.update", entity="message", entity_id=message_id,
                     before={"is_read": message.is_read}, after={"is_read": body.is_read}, request=request)
        message.is_read = body.is_read
        await session.commit()
        await session.refresh(message)
    return ContactMessageResponse.model_validate(message)
