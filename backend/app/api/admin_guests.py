"""
admin_guests.py — Editing guest profiles, and merging duplicates.

Mounted under /api/admin. Reading guests is in admin_routes.py.

  PATCH /guests/{id}             guests.edit; the do-not-rent flag needs guests.manage
  GET   /guests/{id}/duplicates  guests.view
  POST  /guests/{id}/merge       guests.manage: moves the other profile's bookings here and deletes it
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.admin_routes import get_guest
from app.api.v1.auth import require
from app.core.database import get_db
from app.core.permissions import Perm, has_perm
from app.models.models import User
from app.repositories.guest_repo import GuestRepository, clean
from app.schemas.admin import GuestDetail, GuestDuplicate, GuestMerge, GuestUpdate
from app.services import audit_service as audit
from app.services import guest_profiles as profiles
from app.services.guest_display import guest_summary

router = APIRouter(tags=["admin-guests"])


@router.patch("/guests/{guest_id}", response_model=GuestDetail)
async def update_guest(
    guest_id: int,
    payload: GuestUpdate,
    request: Request,
    actor: User = Depends(require(Perm.GUESTS_EDIT)),
    session: AsyncSession = Depends(get_db),
) -> GuestDetail:
    guest = await GuestRepository(session).get(guest_id)
    if guest is None:
        raise errors.guest_not_found(guest_id)
    before = audit.guest_snapshot(guest)
    fields = {k: clean(v) if isinstance(v, str) else v for k, v in payload.model_dump(exclude_unset=True).items()}
    if "full_name" in fields and fields["full_name"] is None:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "NAME_REQUIRED", "The guest needs a name.")

    flags = fields.pop("flags", None)
    flags = list(guest.flags or []) if flags is None else flags
    reason = fields.pop("do_not_rent_reason", guest.do_not_rent_reason)
    banned = profiles.DO_NOT_RENT in flags
    if not banned:
        reason = None
    was_banned = profiles.DO_NOT_RENT in (guest.flags or [])
    if (banned, reason) != (was_banned, guest.do_not_rent_reason) and not has_perm(actor.role, Perm.GUESTS_MANAGE):
        raise errors.api_error(status.HTTP_403_FORBIDDEN, "FORBIDDEN", "Only a manager can change “do not rent”.")
    if banned and not reason:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "REASON_REQUIRED",
                               "Say why this guest shouldn't be given a room.")

    for key, value in fields.items():
        setattr(guest, key, value)
    guest.flags = [f for f in ("vip", "faculty", profiles.DO_NOT_RENT) if f in flags]
    guest.do_not_rent_reason = reason
    after = audit.guest_snapshot(guest)
    # Two different ID numbers can look the same once masked, so say so explicitly.
    if after != before or "national_id" in fields:
        audit.record(session, actor_id=actor.id, action="guest.update", entity="guest", entity_id=guest_id,
                     before=before, after=after, request=request)
    await session.commit()
    return await get_guest(guest_id, session)


@router.get("/guests/{guest_id}/duplicates", response_model=list[GuestDuplicate],
            dependencies=[Depends(require(Perm.GUESTS_VIEW))])
async def guest_duplicates(guest_id: int, session: AsyncSession = Depends(get_db)) -> list[GuestDuplicate]:
    repo = GuestRepository(session)
    if await repo.get(guest_id) is None:
        raise errors.guest_not_found(guest_id)
    return [GuestDuplicate(**guest_summary(await repo.stats_for(gid)).model_dump(), same=same)
            for gid, same in await profiles.duplicates_of(session, guest_id)]


@router.post("/guests/{guest_id}/merge", response_model=GuestDetail)
async def merge_guest(
    guest_id: int,
    payload: GuestMerge,
    request: Request,
    actor: User = Depends(require(Perm.GUESTS_MANAGE)),
    session: AsyncSession = Depends(get_db),
) -> GuestDetail:
    if payload.from_id == guest_id:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "SAME_GUEST", "Pick another profile to merge.")
    try:
        keep, other = await profiles.merge(session, guest_id, payload.from_id,
                                           allow_different_ids=payload.allow_different_ids)
        audit.record(session, actor_id=actor.id, action="guest.merge", entity="guest", entity_id=keep.id,
                     after={"merged_id": payload.from_id, **audit.guest_snapshot(other)}, request=request)
        await session.commit()
    except IntegrityError as exc:   # a booking for the other profile arrived at this very moment
        await session.rollback()
        raise errors.from_integrity_error(exc)
    return await get_guest(guest_id, session)
