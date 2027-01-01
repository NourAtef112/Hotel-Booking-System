"""guests table + bookings.guest_id, backfilled from existing bookings

Guest contact details used to live in two places:
  - admin manual bookings: pipe-encoded into bookings.special_requests as
    "Manual booking for guest: <name>|<email>|<phone>" (the booking itself is
    owned by a staff account), and
  - guest-site bookings: the booking's user (full_name, email) plus the
    bookings.phone_number / university_id / national_id columns.

This creates one `guests` profile per person and links every booking to it.
Profiles are de-duplicated by e-mail (case-insensitive), then by phone number
(ignoring spaces, dashes, dots and brackets), then by the registered account.
Bookings with no e-mail, phone or account get a profile each: two walk-ins
called "Ahmed Ali" are not assumed to be the same person.

Existing special_requests text is left untouched (nothing is lost); new code
stops writing the pipe format.

Revision ID: e6f7a8b9c0d1
Revises: d5e6f7a8b9c0
"""
import re

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "e6f7a8b9c0d1"
down_revision = "d5e6f7a8b9c0"
branch_labels = None
depends_on = None

MANUAL_PREFIX = "Manual booking for guest: "


def _norm_email(v):
    v = (v or "").strip().lower()
    return v or None


def _norm_phone(v):
    v = re.sub(r"[\s\-().]", "", v or "")
    return v or None


def _clean(v):
    v = (v or "").strip()
    return v or None


def _parse_manual(special_requests):
    """(name, email, phone) from the legacy pipe format, or None."""
    if not special_requests or not special_requests.startswith(MANUAL_PREFIX):
        return None
    parts = special_requests[len(MANUAL_PREFIX):].split("|")
    parts += [""] * (3 - len(parts))
    return _clean(parts[0]), _clean(parts[1]), _clean(parts[2])


def upgrade() -> None:
    op.create_table(
        "guests",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("user_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("full_name", sa.String(255), nullable=False),
        sa.Column("email", sa.String(255), nullable=True),
        sa.Column("phone", sa.String(30), nullable=True),
        sa.Column("national_id", sa.String(50), nullable=True),
        sa.Column("university_id", sa.String(50), nullable=True),
        sa.Column("nationality", sa.String(100), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("flags", postgresql.JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )
    op.create_index("ix_guests_email_lower", "guests", [sa.text("lower(email)")])
    op.create_index("ix_guests_phone", "guests", ["phone"])
    op.create_index("ix_guests_national_id", "guests", ["national_id"])
    op.create_index(
        "uq_guests_user_id", "guests", ["user_id"], unique=True, postgresql_where=sa.text("user_id IS NOT NULL")
    )

    op.add_column(
        "bookings",
        sa.Column("guest_id", sa.Integer(), sa.ForeignKey("guests.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_bookings_guest_id", "bookings", ["guest_id"])

    _backfill(op.get_bind())


def _backfill(conn) -> None:
    rows = conn.execute(sa.text(
        """
        SELECT b.id, b.user_id, b.special_requests, b.phone_number, b.university_id, b.national_id,
               u.full_name AS user_name, u.email AS user_email
          FROM bookings b JOIN users u ON u.id = b.user_id
         ORDER BY b.id
        """
    )).mappings().all()

    by_email, by_phone, by_user = {}, {}, {}
    guests = {}  # id -> current field values (to fill blanks)

    for r in rows:
        manual = _parse_manual(r["special_requests"])
        if manual is not None:
            name, email, phone = manual
            user_id = None  # the booking's owner is the staff member, not the guest
            name = name or "Unknown guest"
        else:
            name, email, phone = _clean(r["user_name"]) or "Unknown guest", _clean(r["user_email"]), _clean(r["phone_number"])
            user_id = r["user_id"]
        fields = {
            "full_name": name, "email": email, "phone": phone, "user_id": user_id,
            "university_id": _clean(r["university_id"]), "national_id": _clean(r["national_id"]),
        }

        gid = (by_email.get(_norm_email(email)) if email else None) \
            or (by_phone.get(_norm_phone(phone)) if phone else None) \
            or (by_user.get(user_id) if user_id else None)

        if gid is None:
            gid = conn.execute(sa.text(
                """
                INSERT INTO guests (full_name, email, phone, user_id, university_id, national_id)
                VALUES (:full_name, :email, :phone, :user_id, :university_id, :national_id)
                RETURNING id
                """
            ), fields).scalar_one()
            guests[gid] = dict(fields)
        else:
            # Same person seen again: fill in anything the profile was missing.
            current = guests[gid]
            missing = {k: v for k, v in fields.items() if v is not None and current.get(k) is None}
            if "user_id" in missing and missing["user_id"] in by_user:
                del missing["user_id"]  # that account already has its own profile
            if missing:
                sets = ", ".join(f"{k} = :{k}" for k in missing)
                conn.execute(sa.text(f"UPDATE guests SET {sets} WHERE id = :id"), {**missing, "id": gid})
                current.update(missing)

        current = guests[gid]
        if current.get("email"):
            by_email.setdefault(_norm_email(current["email"]), gid)
        if current.get("phone"):
            by_phone.setdefault(_norm_phone(current["phone"]), gid)
        if current.get("user_id"):
            by_user.setdefault(current["user_id"], gid)

        conn.execute(sa.text("UPDATE bookings SET guest_id = :g WHERE id = :b"), {"g": gid, "b": r["id"]})


def downgrade() -> None:
    # Manual bookings created after the upgrade have no pipe-encoded text; write
    # it back from their guest profile so the old code still shows a name.
    op.execute(
        f"""
        UPDATE bookings b
           SET special_requests = '{MANUAL_PREFIX}' || g.full_name || '|' || coalesce(g.email, '') || '|' || coalesce(g.phone, '')
          FROM guests g, users u
         WHERE b.guest_id = g.id AND u.id = b.user_id AND u.role = 'admin'
           AND (b.special_requests IS NULL OR b.special_requests = '')
        """
    )
    op.drop_index("ix_bookings_guest_id", table_name="bookings")
    op.drop_column("bookings", "guest_id")
    op.drop_index("uq_guests_user_id", table_name="guests")
    op.drop_index("ix_guests_national_id", table_name="guests")
    op.drop_index("ix_guests_phone", table_name="guests")
    op.drop_index("ix_guests_email_lower", table_name="guests")
    op.drop_table("guests")
