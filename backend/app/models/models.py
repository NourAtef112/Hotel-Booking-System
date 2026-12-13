"""
models.py — SQLAlchemy 2.x ORM models for User, Room, Guest, Booking and AuditLog.
Single source of truth. All other model files re-export from here.
"""

from sqlalchemy import BigInteger, Boolean, Column, Date, DateTime, Enum, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import DeclarativeBase, relationship
from sqlalchemy.sql import func


class Base(DeclarativeBase):
    pass


class User(Base):
    __tablename__ = "users"
    # Mirrors migration b3c4d5e6f7a8: a named unique constraint plus a plain index.
    __table_args__ = (UniqueConstraint("firebase_uid", name="uq_users_firebase_uid"),)

    id = Column(Integer, primary_key=True, index=True)
    email = Column(String(255), unique=True, nullable=False, index=True)
    firebase_uid = Column(String(255), nullable=True, index=True)
    hashed_password = Column(String(512), nullable=True)
    full_name = Column(String(255), nullable=False)
    role = Column(
        Enum("guest", "admin", "manager", "front_desk", "housekeeping", "maintenance", "viewer", name="user_role"),
        default="guest",
        nullable=False,
    )
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    bookings = relationship(
        "Booking", back_populates="user", cascade="all, delete-orphan", foreign_keys="Booking.user_id",
    )


class Room(Base):
    __tablename__ = "rooms"

    id = Column(Integer, primary_key=True, index=True)
    room_number = Column(String(100), unique=True, nullable=False, index=True)
    room_type = Column(
        Enum("single", "double", "suite", "vip_suite", name="room_type"),
        nullable=False,
    )
    price_per_night = Column(Numeric(10, 2), nullable=False)
    status = Column(
        Enum("available", "booked", "maintenance", name="room_status"),
        default="available",
        nullable=False,
    )
    is_active = Column(Boolean, default=True, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    bookings = relationship("Booking", back_populates="room")


class Booking(Base):
    __tablename__ = "bookings"

    id = Column(Integer, primary_key=True, index=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    check_in = Column(Date, nullable=False)
    check_out = Column(Date, nullable=False)
    status = Column(
        Enum(
            "pending", "confirmed", "rejected", "cancelled", "completed",
            "checked_in", "checked_out", "no_show",
            name="booking_status",
        ),
        # Overlap is also blocked by the bookings_no_overlap exclusion constraint
        # (migration d5e6f7a8b9c0).
        default="pending",
        nullable=False,
    )
    total_price = Column(Numeric(10, 2), nullable=False)
    special_requests = Column(Text,        nullable=True)
    phone_number     = Column(String(30),  nullable=True)
    university_id    = Column(String(50),  nullable=True)
    national_id      = Column(String(50),  nullable=True)
    # The guest staying (migration e6f7a8b9c0d1). Distinct from user_id, which is
    # the account that made the booking (a staff member for manual bookings).
    guest_id = Column(Integer, ForeignKey("guests.id", ondelete="SET NULL"), nullable=True, index=True)
    # Who entered it (migration a8b9c0d1e2f3): the guest themselves on the website,
    # or the staff member for a manual booking. NULL for bookings made before.
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True, index=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    user = relationship("User", back_populates="bookings", foreign_keys=[user_id])
    room = relationship("Room", back_populates="bookings")
    guest = relationship("Guest", back_populates="bookings")


class Guest(Base):
    """A person who stays at the guest house (one profile across many bookings).

    national_id is PII: API responses mask it unless explicitly revealed.
    """
    __tablename__ = "guests"
    __table_args__ = (
        Index("ix_guests_email_lower", func.lower(text("email"))),
        Index("ix_guests_phone", "phone"),
        Index("ix_guests_national_id", "national_id"),
        # One profile per registered account.
        Index("uq_guests_user_id", "user_id", unique=True, postgresql_where=text("user_id IS NOT NULL")),
    )

    id = Column(Integer, primary_key=True)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    full_name = Column(String(255), nullable=False)
    email = Column(String(255), nullable=True)
    phone = Column(String(30), nullable=True)
    national_id = Column(String(50), nullable=True)
    university_id = Column(String(50), nullable=True)
    nationality = Column(String(100), nullable=True)
    notes = Column(Text, nullable=True)
    # Free-form labels, e.g. ["vip", "faculty"] (guest profiles, roadmap item 15).
    flags = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    bookings = relationship("Booking", back_populates="guest")


class AuditLog(Base):
    """Who changed what, and when. Written in the same transaction as the change.

    `before`/`after` hold only the fields that changed (national IDs masked).
    """
    __tablename__ = "audit_log"
    __table_args__ = (
        Index("ix_audit_log_entity", "entity", "entity_id"),
        Index("ix_audit_log_user_at", "user_id", "at"),
        Index("ix_audit_log_at", "at"),
    )

    id = Column(BigInteger, primary_key=True)
    at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    action = Column(String(50), nullable=False)
    entity = Column(String(30), nullable=False)
    entity_id = Column(Integer, nullable=True)
    before = Column(JSONB, nullable=True)
    after = Column(JSONB, nullable=True)
    ip = Column(String(45), nullable=True)

    user = relationship("User")
