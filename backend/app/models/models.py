"""
models.py — SQLAlchemy 2.x ORM models for User, Room, Guest, Booking and AuditLog.
Single source of truth. All other model files re-export from here.
"""

from sqlalchemy import BigInteger, Boolean, CheckConstraint, Column, Date, DateTime, Enum, ForeignKey, Index, Integer, Numeric, String, Text, UniqueConstraint, text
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

    # Housekeeping (migration c0d1e2f3a4b5). Occupancy is derived from checked-in bookings.
    hk_status = Column(
        Enum("clean", "dirty", "inspected", "pickup", name="room_hk_status"),
        server_default="clean", default="clean", nullable=False,
    )
    availability = Column(
        Enum("in_service", "out_of_order", "out_of_service", name="room_availability"),
        server_default="in_service", default="in_service", nullable=False,
    )
    availability_reason = Column(String(300), nullable=True)
    hk_updated_at = Column(DateTime(timezone=True), nullable=True)
    hk_updated_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    bookings = relationship("Booking", back_populates="room")
    hk_updater = relationship("User", foreign_keys=[hk_updated_by])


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
        CheckConstraint("NOT (flags ? 'do_not_rent') OR do_not_rent_reason IS NOT NULL", name="ck_guests_do_not_rent_reason"),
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
    # "vip", "faculty", "do_not_rent" (GuestFlag in schemas/admin.py).
    flags = Column(JSONB, nullable=False, server_default=text("'[]'::jsonb"))
    do_not_rent_reason = Column(String(300), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now(), nullable=False)

    bookings = relationship("Booking", back_populates="guest")


class RoomBlock(Base):
    """A room off sale for [start_date, end_date): repairs, painting, VIP hold...

    Constraints (migration d1e2f3a4b5c6): end after start; no two blocks in a
    room overlap. Bookings vs blocks is enforced in app/services/room_blocks.py.
    """
    __tablename__ = "room_blocks"
    __table_args__ = (Index("ix_room_blocks_room_dates", "room_id", "start_date"),)

    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    start_date = Column(Date, nullable=False)
    end_date = Column(Date, nullable=False)
    kind = Column(Enum("out_of_order", "out_of_service", name="room_block_kind"),
                  server_default="out_of_order", default="out_of_order", nullable=False)
    reason = Column(String(300), nullable=False)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)

    room = relationship("Room")
    creator = relationship("User")


class HousekeepingTask(Base):
    """A cleaning or inspection job for one room on one day.

    departure / stayover tasks are created automatically (check-out, daily run);
    pickup / inspection are created by staff.
    """
    __tablename__ = "housekeeping_tasks"
    __table_args__ = (
        Index("ix_hk_tasks_due_status", "due_date", "status"),
        Index("ix_hk_tasks_room", "room_id"),
        Index("uq_hk_tasks_auto", "room_id", "due_date", "kind", unique=True,
              postgresql_where=text("kind IN ('departure', 'stayover')")),
    )

    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    booking_id = Column(Integer, ForeignKey("bookings.id", ondelete="SET NULL"), nullable=True)
    kind = Column(Enum("departure", "stayover", "pickup", "inspection", name="hk_task_kind"), nullable=False)
    status = Column(
        Enum("open", "in_progress", "done", "cancelled", name="hk_task_status"),
        server_default="open", default="open", nullable=False,
    )
    due_date = Column(Date, nullable=False)
    assigned_to = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    notes = Column(Text, nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    completed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    room = relationship("Room")
    assignee = relationship("User", foreign_keys=[assigned_to])
    completer = relationship("User", foreign_keys=[completed_by])


class MaintenanceTicket(Base):
    """Something to repair in a room, from the report to the fix.

    block_id is the room block made for this repair, if the room had to close.
    """
    __tablename__ = "maintenance_tickets"
    __table_args__ = (
        Index("ix_maintenance_tickets_status", "status"),
        Index("ix_maintenance_tickets_room", "room_id"),
        Index("ix_maintenance_tickets_block", "block_id"),
    )

    id = Column(Integer, primary_key=True)
    room_id = Column(Integer, ForeignKey("rooms.id", ondelete="CASCADE"), nullable=False)
    title = Column(String(120), nullable=False)
    details = Column(Text, nullable=True)
    priority = Column(Enum("low", "normal", "high", "urgent", name="ticket_priority"),
                      server_default="normal", default="normal", nullable=False)
    status = Column(Enum("open", "in_progress", "done", "cancelled", name="ticket_status"),
                    server_default="open", default="open", nullable=False)
    assigned_to = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    block_id = Column(Integer, ForeignKey("room_blocks.id", ondelete="SET NULL"), nullable=True)
    resolution = Column(String(500), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    started_at = Column(DateTime(timezone=True), nullable=True)
    completed_at = Column(DateTime(timezone=True), nullable=True)
    completed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)

    room = relationship("Room")
    block = relationship("RoomBlock")
    assignee = relationship("User", foreign_keys=[assigned_to])
    creator = relationship("User", foreign_keys=[created_by])
    completer = relationship("User", foreign_keys=[completed_by])


class FolioCharge(Base):
    """Something charged on top of the room. Never deleted: a wrong one is voided."""
    __tablename__ = "folio_charges"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_folio_charges_amount"),
        Index("ix_folio_charges_booking", "booking_id"),
        Index("uq_folio_charges_request", "request_id", unique=True),
    )

    id = Column(Integer, primary_key=True)
    booking_id = Column(Integer, ForeignKey("bookings.id", ondelete="RESTRICT"), nullable=False)
    description = Column(String(200), nullable=False)
    amount = Column(Numeric(10, 2), nullable=False)
    request_id = Column(String(36), nullable=True)   # the form that made it, so a repeat counts once
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)
    voided_at = Column(DateTime(timezone=True), nullable=True)
    voided_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    void_reason = Column(String(300), nullable=True)


class Payment(Base):
    """Money that moved: a payment, or a refund of one (amounts are always positive).

    created_by is NULL for payments a guest made online.
    """
    __tablename__ = "payments"
    __table_args__ = (
        CheckConstraint("amount > 0", name="ck_payments_amount"),
        CheckConstraint("(kind = 'refund') = (refund_of IS NOT NULL)", name="ck_payments_refund_of"),
        Index("ix_payments_booking", "booking_id"),
        Index("ix_payments_created_at", "created_at"),
        Index("uq_payments_request", "request_id", unique=True),
        Index("uq_payments_paymob_reference", "reference", unique=True,
              postgresql_where=text("method = 'paymob' AND kind = 'payment'")),
    )

    id = Column(Integer, primary_key=True)
    booking_id = Column(Integer, ForeignKey("bookings.id", ondelete="RESTRICT"), nullable=False)
    kind = Column(Enum("payment", "refund", name="payment_kind"),
                  server_default="payment", default="payment", nullable=False)
    method = Column(Enum("cash", "bank_transfer", "paymob", name="payment_method"), nullable=False)
    amount = Column(Numeric(10, 2), nullable=False)
    reference = Column(String(100), nullable=True)   # bank or Paymob transaction id
    note = Column(String(300), nullable=True)
    refund_of = Column(Integer, ForeignKey("payments.id", ondelete="RESTRICT"), nullable=True)
    request_id = Column(String(36), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class GuestMessage(Base):
    """An e-mail or WhatsApp message to a booking's guest. created_by is NULL when it went out by itself."""
    __tablename__ = "guest_messages"
    __table_args__ = (
        CheckConstraint("channel IN ('email', 'whatsapp')", name="ck_guest_messages_channel"),
        CheckConstraint("status IN ('queued', 'sent', 'failed', 'opened')", name="ck_guest_messages_status"),
        Index("ix_guest_messages_booking", "booking_id"),
    )

    id = Column(Integer, primary_key=True)
    booking_id = Column(Integer, ForeignKey("bookings.id", ondelete="CASCADE"), nullable=False)
    channel = Column(String(20), nullable=False)
    kind = Column(String(30), nullable=False)
    recipient = Column(String(255), nullable=False)
    subject = Column(String(200), nullable=True)
    body = Column(Text, nullable=False)
    status = Column(String(20), nullable=False)
    error = Column(String(300), nullable=True)
    created_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class NightAudit(Base):
    """A day that was checked and closed, with the figures as they were then."""
    __tablename__ = "night_audits"
    __table_args__ = (UniqueConstraint("day", name="uq_night_audits_day"),)

    id = Column(Integer, primary_key=True)
    day = Column(Date, nullable=False)
    figures = Column(JSONB, nullable=False)
    note = Column(String(1000), nullable=True)
    closed_by = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    closed_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class SavedForm(Base):
    """Which form made what, so sending the same one twice counts once (see services/saved_forms.py)."""
    __tablename__ = "saved_forms"

    request_id = Column(String(36), primary_key=True)
    entity = Column(String(30), nullable=False)
    entity_id = Column(Integer, nullable=False)
    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class LoginAttempt(Base):
    """A recent sign-in attempt whose password was not right (see services/login_guard.py)."""
    __tablename__ = "login_attempts"
    __table_args__ = (
        Index("ix_login_attempts_email_at", "email", "at"),
        Index("ix_login_attempts_at", "at"),
    )

    id = Column(BigInteger, primary_key=True)
    email = Column(String(255), nullable=False)
    ip = Column(String(45), nullable=False)
    at = Column(DateTime(timezone=True), nullable=False)


class RevokedToken(Base):
    """A token its owner signed out of, kept until it expires (see services/revoked_tokens.py)."""
    __tablename__ = "revoked_tokens"
    __table_args__ = (Index("ix_revoked_tokens_expires_at", "expires_at"),)

    token_hash = Column(String(64), primary_key=True)
    expires_at = Column(DateTime(timezone=True), nullable=False)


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


class NotificationState(Base):
    """How far each staff member has read / cleared the notification feed (audit_log ids)."""
    __tablename__ = "notification_state"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    seen_id = Column(BigInteger, server_default="0", nullable=False)
    cleared_id = Column(BigInteger, server_default="0", nullable=False)
    updated_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False)


class NotificationDismissal(Base):
    """One feed entry a staff member closed."""
    __tablename__ = "notification_dismissals"

    user_id = Column(Integer, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    audit_id = Column(BigInteger, ForeignKey("audit_log.id", ondelete="CASCADE"), primary_key=True)


class ContactMessage(Base):
    """A message sent from the guest site's contact form to the housing office."""

    __tablename__ = "contact_messages"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(160), nullable=False)
    email = Column(String(255), nullable=False)
    phone = Column(String(30), nullable=True)
    message = Column(Text, nullable=False)
    is_read = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now(), nullable=False, index=True)
