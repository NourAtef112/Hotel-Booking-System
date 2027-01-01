"""
admin_audit.py — Read the audit log (roles with audit.view).

GET /api/admin/audit?entity=&entity_id=&user_id=&action=&date_from=&date_to=&page=&page_size=
Newest first. Dates are inclusive calendar days in the guest house's time
zone (Africa/Cairo); Postgres does the conversion, so no tz package is needed.
"""

from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.api.v1.auth import require
from app.core.database import get_db
from app.core.permissions import Perm
from app.models.models import AuditLog

LOCAL_TZ = "Africa/Cairo"

router = APIRouter(prefix="/audit", tags=["admin-audit"], dependencies=[Depends(require(Perm.AUDIT_VIEW))])


class AuditEntry(BaseModel):
    id: int
    at: datetime
    user_id: int | None
    user_name: str | None
    user_email: str | None
    action: str
    entity: str
    entity_id: int | None
    before: dict[str, Any] | None
    after: dict[str, Any] | None
    ip: str | None


class AuditPage(BaseModel):
    items: list[AuditEntry]
    total: int
    page: int
    page_size: int


@router.get("", response_model=AuditPage)
async def list_audit(
    entity: str | None = Query(default=None, max_length=30),
    entity_id: int | None = None,
    user_id: int | None = None,
    action: str | None = Query(default=None, max_length=50, description="Exact action, or a prefix ending in '.' (e.g. 'booking.')"),
    date_from: date | None = None,
    date_to: date | None = None,
    page: int = Query(default=1, ge=1),
    page_size: int = Query(default=50, ge=1, le=200),
    session: AsyncSession = Depends(get_db),
) -> AuditPage:
    conds = []
    if entity:
        conds.append(AuditLog.entity == entity)
    if entity_id is not None:
        conds.append(AuditLog.entity_id == entity_id)
    if user_id is not None:
        conds.append(AuditLog.user_id == user_id)
    if action:
        conds.append(AuditLog.action.startswith(action) if action.endswith(".") else AuditLog.action == action)
    local_at = func.timezone(LOCAL_TZ, AuditLog.at)  # wall-clock time in Cairo
    if date_from:
        conds.append(local_at >= datetime.combine(date_from, time.min))
    if date_to:
        conds.append(local_at < datetime.combine(date_to + timedelta(days=1), time.min))

    total = (await session.execute(select(func.count(AuditLog.id)).where(*conds))).scalar_one()
    rows = (await session.execute(
        select(AuditLog)
        .where(*conds)
        .options(selectinload(AuditLog.user))
        .order_by(AuditLog.at.desc(), AuditLog.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    )).scalars().all()

    return AuditPage(
        items=[
            AuditEntry(
                id=r.id, at=r.at, user_id=r.user_id,
                user_name=r.user.full_name if r.user else None,
                user_email=r.user.email if r.user else None,
                action=r.action, entity=r.entity, entity_id=r.entity_id,
                before=r.before, after=r.after, ip=r.ip,
            )
            for r in rows
        ],
        total=total,
        page=page,
        page_size=page_size,
    )
