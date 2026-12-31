from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.v1.auth import require
from app.core.permissions import Perm
from app.core.database import get_db
from app.repositories.sql_booking_repository import SQLBookingRepository
from app.schemas.booking import BookingPublic, BookingStatusUpdate
from app.schemas.common import ErrorResponse
from app.services import audit_service as audit
from app.services import guest_profiles as profiles
from app.api import admin_errors
from app.services.booking_service import _ALLOWED_TRANSITIONS, FRONT_DESK_STATUSES

router = APIRouter(prefix="/admin", tags=["admin"])


def get_booking_repo(db: AsyncSession = Depends(get_db)) -> SQLBookingRepository:
    return SQLBookingRepository(db)


@router.get(
    "/bookings",
    response_model=list[BookingPublic],
    status_code=200,
)
async def list_all_bookings(
    _admin=Depends(require(Perm.BOOKINGS_VIEW)),
    repo=Depends(get_booking_repo),
) -> list[BookingPublic]:
    bookings = await repo.get_all_bookings()
    return [BookingPublic.model_validate(b.__dict__) for b in bookings]


@router.patch(
    "/bookings/{booking_id}",
    response_model=BookingPublic,
    status_code=200,
    responses={
        404: {"model": ErrorResponse, "description": "Booking not found"},
        422: {"model": ErrorResponse, "description": "Invalid status transition"},
    },
)
async def update_booking_status(
    booking_id: int,
    body: BookingStatusUpdate,
    request: Request,
    actor=Depends(require(Perm.BOOKINGS_STATUS)),
    repo=Depends(get_booking_repo),
    db: AsyncSession = Depends(get_db),
) -> BookingPublic:
    booking = await repo.get_booking_by_id(booking_id)
    if booking is None:
        raise HTTPException(
            status_code=404,
            detail={"error_code": "BOOKING_NOT_FOUND", "message": f"Booking {booking_id} not found"},
        )

    new_status = body.status.value
    if new_status in FRONT_DESK_STATUSES:
        raise admin_errors.use_front_desk_action(new_status)
    allowed = _ALLOWED_TRANSITIONS.get(booking.status, set())
    if new_status not in allowed:
        raise HTTPException(
            status_code=422,
            detail={
                "error_code": "ILLEGAL_STATE_TRANSITION",
                "message": f"Cannot transition from '{booking.status}' to '{new_status}'",
            },
        )

    if new_status == "confirmed":
        await profiles.ensure_booking_allowed(db, booking_id)

    updated = await repo.update_booking_status(booking_id, new_status)
    audit.record(db, actor_id=actor.id, action="booking.status", entity="booking", entity_id=booking_id,
                 before={"status": booking.status}, after={"status": new_status}, request=request)
    await db.commit()
    return BookingPublic.model_validate(updated.__dict__)
