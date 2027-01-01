"""
audit_service.py — Record who changed what.

`record()` adds an AuditLog row to the caller's session, so it is committed
(or rolled back) together with the change it describes. Callers pass plain
snapshots of the entity before and after; only the fields that differ are
stored. National IDs never reach the log unmasked.
"""

from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any

from fastapi import Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.models import AuditLog
from app.services.guest_display import mask_id


def _plain(value: Any) -> Any:
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, Decimal):
        return float(value)
    return value


def client_ip(request: Request | None) -> str | None:
    if request is None or request.client is None:
        return None
    return request.client.host[:45]


def diff(before: dict | None, after: dict | None) -> tuple[dict | None, dict | None]:
    """Keep only keys whose value changed (all keys when one side is missing)."""
    if before is None or after is None:
        return before, after
    keys = [k for k in {**before, **after} if before.get(k) != after.get(k)]
    return {k: before.get(k) for k in keys}, {k: after.get(k) for k in keys}


def record(
    session: AsyncSession,
    *,
    actor_id: int | None,
    action: str,
    entity: str,
    entity_id: int | None,
    before: dict | None = None,
    after: dict | None = None,
    request: Request | None = None,
) -> AuditLog:
    before, after = diff(before, after)
    entry = AuditLog(
        user_id=actor_id,
        action=action,
        entity=entity,
        entity_id=entity_id,
        before={k: _plain(v) for k, v in before.items()} if before else None,
        after={k: _plain(v) for k, v in after.items()} if after else None,
        ip=client_ip(request),
    )
    session.add(entry)
    return entry


# ── Snapshots: what is worth recording for each entity ────────────────────────

def booking_snapshot(b) -> dict:
    snap = {
        "room_id": b.room_id,
        "check_in": b.check_in,
        "check_out": b.check_out,
        "status": b.status,
        "guest_id": b.guest_id,
        "total_price": b.total_price,
    }
    # Guest details live on the profile when there is one (read only if loaded:
    # async sessions can't lazy-load).
    guest = b.__dict__.get("guest")
    if guest is not None:
        snap.update({
            "guest_name": guest.full_name,
            "guest_email": guest.email,
            "guest_phone": guest.phone,
            "university_id": guest.university_id,
            "national_id": mask_id(guest.national_id),
        })
    else:
        snap.update({
            "guest_phone": b.phone_number,
            "university_id": b.university_id,
            "national_id": mask_id(b.national_id),
        })
    return snap


def guest_snapshot(g) -> dict:
    return {
        "full_name": g.full_name,
        "email": g.email,
        "phone": g.phone,
        "university_id": g.university_id,
        "national_id": mask_id(g.national_id),
        "nationality": g.nationality,
        "notes": g.notes,
        "flags": list(g.flags or []),
        "do_not_rent_reason": g.do_not_rent_reason,
    }


def room_snapshot(r) -> dict:
    return {
        "room_number": r.room_number,
        "type": r.room_type,
        "price_per_night": r.price_per_night,
        "is_active": r.is_active,
    }


def staff_snapshot(u) -> dict:
    return {"email": u.email, "full_name": u.full_name, "role": u.role, "is_active": u.is_active}
