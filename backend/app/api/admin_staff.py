"""
admin_staff.py — Staff accounts, for roles with staff.manage.

Mounted under /api/admin. Accounts are never hard-deleted: deactivating one
blocks it on its next request (get_current_user checks is_active every time).

Safety rules:
  - you can't change your own role or deactivate yourself;
  - only an admin can create, change or deactivate an admin account.
The first rule also means one account that can manage staff always remains:
whoever makes a change has that access and can't remove it from themselves.
"""

from __future__ import annotations

import secrets

from fastapi import APIRouter, Depends, Request, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api import admin_errors as errors
from app.api.v1.auth import require
from app.core import security
from app.core.database import get_db
from app.core.permissions import ADMIN_ONLY_ROLES, ROLE_PERMISSIONS, STAFF_ROLES, Perm
from app.models.models import User
from app.services import audit_service as audit
from app.services import login_guard
from app.schemas.staff import (
    RoleInfo,
    StaffCreate,
    StaffCreated,
    StaffMember,
    StaffUpdate,
    TemporaryPassword,
)

router = APIRouter(prefix="/staff", tags=["admin-staff"])
manage_staff = require(Perm.STAFF_MANAGE)


def _temporary_password() -> str:
    return secrets.token_urlsafe(9)  # 12 URL-safe characters


async def _get_staff(session: AsyncSession, user_id: int) -> User:
    user = (await session.execute(select(User).where(User.id == user_id))).scalar_one_or_none()
    if user is None or user.role not in STAFF_ROLES:
        raise errors.api_error(status.HTTP_404_NOT_FOUND, "STAFF_NOT_FOUND", f"Staff account #{user_id} was not found.")
    return user


def _check_admin_rule(actor: User, *roles: str | None) -> None:
    if actor.role != "admin" and any(r in ADMIN_ONLY_ROLES for r in roles):
        raise errors.api_error(status.HTTP_403_FORBIDDEN, "FORBIDDEN", "Only an admin can create or change admin accounts.")


def _check_not_self(actor: User, target: User, what: str) -> None:
    if actor.id == target.id:
        raise errors.api_error(status.HTTP_422_UNPROCESSABLE_ENTITY, "CANNOT_CHANGE_SELF", f"You can't {what} your own account.")


@router.get("/roles", response_model=list[RoleInfo], dependencies=[Depends(manage_staff)])
async def list_roles() -> list[RoleInfo]:
    return [
        RoleInfo(role=role, permissions=sorted(p.value for p in perms))
        for role, perms in ROLE_PERMISSIONS.items()
    ]


@router.get("", response_model=list[StaffMember], dependencies=[Depends(manage_staff)])
async def list_staff(session: AsyncSession = Depends(get_db)) -> list[StaffMember]:
    rows = (await session.execute(
        select(User).where(User.role.in_(STAFF_ROLES)).order_by(User.is_active.desc(), func.lower(User.full_name))
    )).scalars().all()
    return [StaffMember.model_validate(u) for u in rows]


@router.post("", response_model=StaffCreated, status_code=status.HTTP_201_CREATED)
async def create_staff(
    body: StaffCreate,
    request: Request,
    actor: User = Depends(manage_staff),
    session: AsyncSession = Depends(get_db),
) -> StaffCreated:
    _check_admin_rule(actor, body.role)
    email = body.email.strip().lower()
    taken = (await session.execute(select(User.id).where(func.lower(User.email) == email))).scalar_one_or_none()
    if taken is not None:
        raise errors.api_error(status.HTTP_409_CONFLICT, "EMAIL_TAKEN", f"An account with {email} already exists.")

    temporary = None if body.password else _temporary_password()
    user = User(
        email=email,
        full_name=body.full_name.strip(),
        role=body.role,
        is_active=True,
        hashed_password=security.hash_password(body.password or temporary),
    )
    session.add(user)
    await session.flush()
    await session.refresh(user)
    audit.record(session, actor_id=actor.id, action="staff.create", entity="user", entity_id=user.id,
                 after=audit.staff_snapshot(user), request=request)
    member = StaffMember.model_validate(user)
    await session.commit()
    return StaffCreated(member=member, temporary_password=temporary)


@router.patch("/{user_id}", response_model=StaffMember)
async def update_staff(
    user_id: int,
    body: StaffUpdate,
    request: Request,
    actor: User = Depends(manage_staff),
    session: AsyncSession = Depends(get_db),
) -> StaffMember:
    target = await _get_staff(session, user_id)
    before = audit.staff_snapshot(target)
    if body.role is not None and body.role != target.role:
        _check_not_self(actor, target, "change the role of")
        _check_admin_rule(actor, target.role, body.role)
        target.role = body.role
    elif target.role in ADMIN_ONLY_ROLES:
        _check_admin_rule(actor, target.role)
    if body.full_name is not None:
        target.full_name = body.full_name.strip()
    await session.flush()
    audit.record(session, actor_id=actor.id, action="staff.update", entity="user", entity_id=target.id,
                 before=before, after=audit.staff_snapshot(target), request=request)
    member = StaffMember.model_validate(target)
    await session.commit()
    return member


@router.post("/{user_id}/deactivate", response_model=StaffMember)
async def deactivate_staff(
    user_id: int,
    request: Request,
    actor: User = Depends(manage_staff),
    session: AsyncSession = Depends(get_db),
) -> StaffMember:
    target = await _get_staff(session, user_id)
    _check_not_self(actor, target, "deactivate")
    _check_admin_rule(actor, target.role)
    target.is_active = False
    await session.flush()
    audit.record(session, actor_id=actor.id, action="staff.deactivate", entity="user", entity_id=target.id,
                 before={"is_active": True}, after={"is_active": False}, request=request)
    member = StaffMember.model_validate(target)
    await session.commit()
    return member


@router.post("/{user_id}/activate", response_model=StaffMember)
async def activate_staff(
    user_id: int,
    request: Request,
    actor: User = Depends(manage_staff),
    session: AsyncSession = Depends(get_db),
) -> StaffMember:
    target = await _get_staff(session, user_id)
    _check_admin_rule(actor, target.role)
    target.is_active = True
    await session.flush()
    audit.record(session, actor_id=actor.id, action="staff.activate", entity="user", entity_id=target.id,
                 before={"is_active": False}, after={"is_active": True}, request=request)
    member = StaffMember.model_validate(target)
    await session.commit()
    return member


@router.post("/{user_id}/reset-password", response_model=TemporaryPassword)
async def reset_staff_password(
    user_id: int,
    request: Request,
    actor: User = Depends(manage_staff),
    session: AsyncSession = Depends(get_db),
) -> TemporaryPassword:
    """Sets a new temporary password and returns it once; pass it on in person."""
    target = await _get_staff(session, user_id)
    _check_admin_rule(actor, target.role)
    temporary = _temporary_password()
    target.hashed_password = security.hash_password(temporary)
    await login_guard.clear(session, target.email)   # they can use the new password at once
    audit.record(session, actor_id=actor.id, action="staff.reset_password", entity="user", entity_id=target.id,
                 request=request)
    await session.commit()
    return TemporaryPassword(temporary_password=temporary)
