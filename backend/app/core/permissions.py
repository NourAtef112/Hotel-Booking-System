"""
permissions.py — Staff roles and what each one may do.

Roles are stored on users.role. Permissions are not stored anywhere: they are
derived from the role through ROLE_PERMISSIONS, so changing what a role can do
is a code change that goes through review.

`admin` is kept as a superuser (same as manager) so existing accounts, the
Framer staff login and scripts/create_admin.py keep working.
"""

from __future__ import annotations

from enum import Enum


class Perm(str, Enum):
    BOOKINGS_VIEW = "bookings.view"
    BOOKINGS_CREATE = "bookings.create"
    BOOKINGS_EDIT = "bookings.edit"
    BOOKINGS_STATUS = "bookings.status"
    ROOMS_VIEW = "rooms.view"
    ROOMS_MANAGE = "rooms.manage"
    ROOMS_AVAILABILITY = "rooms.availability"   # out of order / out of service
    HOUSEKEEPING_UPDATE = "housekeeping.update"  # cleaning status and housekeeping tasks
    GUESTS_VIEW = "guests.view"
    GUESTS_VIEW_PII = "guests.view_pii"
    GUESTS_EDIT = "guests.edit"          # contact details, notes, VIP / faculty flags
    GUESTS_MANAGE = "guests.manage"      # do-not-rent flag, merging duplicate profiles
    GUESTS_MESSAGE = "guests.message"    # write to a guest by e-mail or WhatsApp
    MESSAGES_VIEW = "messages.view"      # contact-form messages from the guest site
    MESSAGES_MANAGE = "messages.manage"  # mark them read / unread
    STAFF_MANAGE = "staff.manage"
    AUDIT_VIEW = "audit.view"
    REPORTS_VIEW = "reports.view"        # occupancy and revenue reports
    PAYMENTS_VIEW = "payments.view"      # a booking's charges, payments and balance
    PAYMENTS_TAKE = "payments.take"      # record payments and extra charges
    PAYMENTS_REFUND = "payments.refund"  # refund payments and remove charges
    MAINTENANCE_VIEW = "maintenance.view"      # repair tickets
    MAINTENANCE_REPORT = "maintenance.report"  # report something broken
    MAINTENANCE_MANAGE = "maintenance.manage"  # assign, work on and finish tickets
    NIGHT_AUDIT_VIEW = "night_audit.view"
    NIGHT_AUDIT_RUN = "night_audit.run"        # close the day
    NIGHT_AUDIT_REOPEN = "night_audit.reopen"  # open the last closed day again


GUEST_ROLE = "guest"

ROLE_PERMISSIONS: dict[str, frozenset[Perm]] = {
    "admin": frozenset(Perm),
    "manager": frozenset(Perm),
    "front_desk": frozenset({
        Perm.BOOKINGS_VIEW, Perm.BOOKINGS_CREATE, Perm.BOOKINGS_EDIT, Perm.BOOKINGS_STATUS,
        Perm.ROOMS_VIEW, Perm.GUESTS_VIEW, Perm.GUESTS_EDIT, Perm.GUESTS_MESSAGE,
        Perm.MESSAGES_VIEW, Perm.MESSAGES_MANAGE,
        Perm.PAYMENTS_VIEW, Perm.PAYMENTS_TAKE, Perm.MAINTENANCE_VIEW, Perm.MAINTENANCE_REPORT,
        Perm.NIGHT_AUDIT_VIEW, Perm.NIGHT_AUDIT_RUN,
    }),
    # Housekeeping and maintenance plan their work around who is in which room,
    # so both read bookings (the dashboard's room views need them).
    "housekeeping": frozenset({
        Perm.BOOKINGS_VIEW, Perm.ROOMS_VIEW, Perm.HOUSEKEEPING_UPDATE, Perm.MAINTENANCE_VIEW, Perm.MAINTENANCE_REPORT,
    }),
    "maintenance": frozenset({
        Perm.BOOKINGS_VIEW, Perm.ROOMS_VIEW, Perm.ROOMS_AVAILABILITY,
        Perm.MAINTENANCE_VIEW, Perm.MAINTENANCE_REPORT, Perm.MAINTENANCE_MANAGE,
    }),
    # Read-only oversight (reports, audits).
    "viewer": frozenset({
        Perm.BOOKINGS_VIEW, Perm.ROOMS_VIEW, Perm.GUESTS_VIEW, Perm.MESSAGES_VIEW, Perm.AUDIT_VIEW,
        Perm.REPORTS_VIEW, Perm.PAYMENTS_VIEW, Perm.MAINTENANCE_VIEW, Perm.NIGHT_AUDIT_VIEW,
    }),
}

STAFF_ROLES: tuple[str, ...] = tuple(ROLE_PERMISSIONS)
ALL_ROLES: tuple[str, ...] = (GUEST_ROLE, *STAFF_ROLES)

# Only an admin may hand out (or take away) the admin role.
ADMIN_ONLY_ROLES = frozenset({"admin"})


def permissions_for(role: str | None) -> frozenset[Perm]:
    return ROLE_PERMISSIONS.get(role or "", frozenset())


def is_staff(role: str | None) -> bool:
    return role in ROLE_PERMISSIONS


def has_perm(role: str | None, perm: Perm) -> bool:
    return perm in permissions_for(role)
