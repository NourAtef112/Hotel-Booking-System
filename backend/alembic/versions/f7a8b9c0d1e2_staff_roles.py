"""staff roles: manager, front_desk, housekeeping, maintenance, viewer

Revision ID: f7a8b9c0d1e2
Revises: e6f7a8b9c0d1
Create Date: 2026-12-13

`admin` stays as a superuser, so existing accounts keep working unchanged.
What each role may do lives in app/core/permissions.py, not in the database.
"""

from alembic import op

revision = "f7a8b9c0d1e2"
down_revision = "e6f7a8b9c0d1"
branch_labels = None
depends_on = None

NEW_ROLES = ("manager", "front_desk", "housekeeping", "maintenance", "viewer")


def upgrade() -> None:
    # ADD VALUE can't be used in the transaction that adds it, so commit it on its own.
    with op.get_context().autocommit_block():
        for role in NEW_ROLES:
            op.execute(f"ALTER TYPE user_role ADD VALUE IF NOT EXISTS '{role}'")


def downgrade() -> None:
    # Postgres can't drop enum values: rebuild the type. Managers keep full access
    # as admins; every other staff account is switched off rather than silently
    # turned into a guest account.
    op.execute("UPDATE users SET role = 'admin' WHERE role = 'manager'")
    op.execute(
        "UPDATE users SET role = 'guest', is_active = false "
        "WHERE role IN ('front_desk', 'housekeeping', 'maintenance', 'viewer')"
    )
    op.execute("ALTER TYPE user_role RENAME TO user_role_old")
    op.execute("CREATE TYPE user_role AS ENUM ('guest', 'admin')")
    op.execute("ALTER TABLE users ALTER COLUMN role DROP DEFAULT")
    op.execute("ALTER TABLE users ALTER COLUMN role TYPE user_role USING role::text::user_role")
    op.execute("ALTER TABLE users ALTER COLUMN role SET DEFAULT 'guest'")
    op.execute("DROP TYPE user_role_old")
