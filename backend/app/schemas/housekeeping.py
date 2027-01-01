"""Schemas for the housekeeping board, room cleaning status and tasks."""

from __future__ import annotations

from datetime import date, datetime
from typing import Literal

from pydantic import BaseModel, Field

HKStatus = Literal["clean", "dirty", "inspected", "pickup"]
Availability = Literal["in_service", "out_of_order", "out_of_service"]
TaskKind = Literal["departure", "stayover", "pickup", "inspection"]
StaffTaskKind = Literal["pickup", "inspection"]
TaskStatus = Literal["open", "in_progress", "done", "cancelled"]


class TaskOut(BaseModel):
    id: int
    room_id: int
    booking_id: int | None = None
    kind: TaskKind
    status: TaskStatus
    due_date: date
    assigned_to: int | None = None
    assigned_to_name: str | None = None
    notes: str | None = None
    created_at: datetime
    started_at: datetime | None = None
    completed_at: datetime | None = None
    completed_by_name: str | None = None


class BlockToday(BaseModel):
    id: int
    kind: str
    reason: str
    start_date: date
    end_date: date                         # first day the room is back (exclusive)


class BoardRoom(BaseModel):
    id: int
    room_number: str
    type: str
    hk_status: HKStatus
    availability: Availability
    availability_reason: str | None = None
    occupied: bool
    guest_name: str | None = None          # who is checked in now
    arrival_today: bool                    # someone is due in today: clean this first
    departure_today: bool                  # the checked-in guest is due out today (or overdue)
    hk_updated_at: datetime | None = None
    hk_updated_by_name: str | None = None
    tasks: list[TaskOut]
    block_today: BlockToday | None = None  # a planned room block covering today


class StaffRef(BaseModel):
    id: int
    name: str


class HousekeepingBoard(BaseModel):
    date: date
    rooms: list[BoardRoom]
    staff: list[StaffRef]                   # who tasks can be assigned to


class RoomHKUpdate(BaseModel):
    hk_status: HKStatus


class RoomAvailabilityUpdate(BaseModel):
    availability: Availability
    reason: str | None = Field(default=None, max_length=300)  # required unless in_service


class TaskCreate(BaseModel):
    room_id: int
    kind: StaffTaskKind
    notes: str | None = Field(default=None, max_length=1000)
    assigned_to: int | None = None
    due_date: date | None = None            # default: today
    request_id: str | None = Field(default=None, min_length=8, max_length=36)   # see services/saved_forms.py


class TaskUpdate(BaseModel):
    """Only the fields sent are changed; send assigned_to: null to unassign."""
    status: TaskStatus | None = None
    assigned_to: int | None = None
    notes: str | None = Field(default=None, max_length=1000)
