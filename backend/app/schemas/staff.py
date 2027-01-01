"""Staff account management (dashboard → /api/admin/staff)."""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field

StaffRole = Literal["admin", "manager", "front_desk", "housekeeping", "maintenance", "viewer"]


class StaffMember(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    email: str
    full_name: str
    role: StaffRole
    is_active: bool
    created_at: datetime


class StaffCreate(BaseModel):
    email: EmailStr
    full_name: str = Field(min_length=1, max_length=255)
    role: StaffRole
    # Leave out to have the server generate a one-time temporary password.
    password: str | None = Field(default=None, min_length=8, max_length=128)


class StaffUpdate(BaseModel):
    full_name: str | None = Field(default=None, min_length=1, max_length=255)
    role: StaffRole | None = None


class StaffCreated(BaseModel):
    member: StaffMember
    temporary_password: str | None = None


class TemporaryPassword(BaseModel):
    temporary_password: str


class RoleInfo(BaseModel):
    role: StaffRole
    permissions: list[str]
