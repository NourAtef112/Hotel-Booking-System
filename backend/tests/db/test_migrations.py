"""Alembic migrations against a real database."""

from __future__ import annotations

import asyncio

from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.engine import make_url
from sqlalchemy.pool import NullPool

from app.models.models import Base
from tests.db.conftest import alembic_config, recreate_and_migrate


def _head(url: str) -> str:
    return ScriptDirectory.from_config(alembic_config(url)).get_current_head()


async def test_database_is_at_head(db_session: AsyncSession, migrated_db: str):
    current = (await db_session.execute(text("SELECT version_num FROM alembic_version"))).scalar_one()
    assert current == _head(migrated_db)


def test_downgrade_to_base_and_back_up(migrated_db: str):
    """Every migration's downgrade() works, and re-upgrading lands at head.

    Uses its own throwaway database so the shared one stays untouched.
    """
    url = make_url(migrated_db)
    scratch = url.set(database=f"{url.database}_roundtrip").render_as_string(hide_password=False)

    recreate_and_migrate(scratch, "head")
    cfg = alembic_config(scratch)
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")

    async def current_rev() -> str:
        engine = create_async_engine(scratch, poolclass=NullPool)
        async with engine.connect() as conn:
            rev = (await conn.execute(text("SELECT version_num FROM alembic_version"))).scalar_one()
        await engine.dispose()
        return rev

    assert asyncio.run(current_rev()) == _head(scratch)


async def test_models_match_migrations(db_session: AsyncSession):
    """The ORM models and the migrated schema agree (tables, columns, indexes).

    main.py also runs create_all_tables() at startup, which would silently paper
    over a missing migration in dev; this test catches that drift.
    """
    def diff(sync_conn):
        ctx = MigrationContext.configure(sync_conn, opts={"compare_type": True})
        return compare_metadata(ctx, Base.metadata)

    conn = await db_session.connection()
    changes = await conn.run_sync(diff)
    assert changes == [], f"models and migrations disagree: {changes}"
