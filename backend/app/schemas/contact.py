from datetime import datetime

from pydantic import BaseModel, EmailStr, Field, field_validator


class ContactMessageCreate(BaseModel):
    """What the guest site's contact form sends."""

    name: str = Field(min_length=1, max_length=160)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=30)
    message: str = Field(min_length=1, max_length=5000)

    @field_validator("name", "message")
    @classmethod
    def not_blank(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("must not be empty")
        return value

    @field_validator("phone")
    @classmethod
    def blank_phone_is_none(cls, value: str | None) -> str | None:
        value = (value or "").strip()
        return value or None


class ContactMessageResponse(BaseModel):
    id: int
    name: str
    email: str
    phone: str | None
    message: str
    is_read: bool
    created_at: datetime

    model_config = {"from_attributes": True}


class ContactMessageUpdate(BaseModel):
    is_read: bool
