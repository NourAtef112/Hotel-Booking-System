"""
Real-PostgreSQL test harness.

Everything under tests/db/ runs against an actual Postgres database built by
`alembic upgrade head`, so migrations, enum values, constraints (e.g. the
bookings_no_overlap exclusion constraint) and SQL aggregates are exercised for
real. The rest of the suite keeps using the in-memory fakes.

Enable it by pointing TEST_DATABASE_URL at a *disposable* database name. The
database is dropped and recreated at the start of every test session:

    docker compose up -d db
    TEST_DATABASE_URL=postgresql+asyncpg://postgres:postgres@localhost:5555/university_housing_test \
        pytest -m db

(or `make test-db`). When TEST_DATABASE_URL is unset these tests are skipped.

Isolation: each test runs inside one outer transaction that is rolled back at
the end. Code under test may call session.commit() freely; with
join_transaction_mode="create_savepoint" those commits only release a
SAVEPOINT, and the whole test is undone afterwards.
"""

from __future__ import annotations

import asyncio
import os
from pathlib import Path
from typing import AsyncIterator

import asyncpg
import httpx
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy.engine import make_url
from sqlalchemy.ext.asyncio import AsyncSession, create_async_engine
from sqlalchemy.pool import NullPool

TEST_DB_ENV = "TEST_DATABASE_URL"
BACKEND_DIR = Path(__file__).resolve().parents[2]
DB_TESTS_DIR = Path(__file__).resolve().parent


# ── Marking / skipping ────────────────────────────────────────────────────────

def pytest_collection_modifyitems(config, items):
    """Mark every test in tests/db with `db`, and skip them without a test DB."""
    skip = pytest.mark.skip(reason=f"{TEST_DB_ENV} not set (see tests/db/conftest.py)")
    enabled = bool(os.environ.get(TEST_DB_ENV))
    for item in items:
        if DB_TESTS_DIR in Path(str(item.fspath)).resolve().parents:
            item.add_marker(pytest.mark.db)
            if not enabled:
                item.add_marker(skip)


# ── Helpers ───────────────────────────────────────────────────────────────────

def _normalise(url: str) -> str:
    """Accept postgres:// / postgresql:// and force the asyncpg driver."""
    for prefix in ("postgres://", "postgresql://"):
        if url.startswith(prefix):
            return "postgresql+asyncpg://" + url[len(prefix):]
    return url


def _safe_db_name(name: str | None) -> str:
    # The harness DROPs this database. Refuse anything that is not obviously
    # a throwaway test database, so a misconfigured env var can't wipe real data.
    if not name or "test" not in name.lower():
        raise pytest.UsageError(
            f"{TEST_DB_ENV} must name a disposable database containing 'test' "
            f"(got {name!r}); it is dropped and recreated on every run."
        )
    return name


async def _recreate_database(url: str) -> None:
    u = make_url(url)
    name = _safe_db_name(u.database)
    conn = await asyncpg.connect(
        user=u.username, password=u.password, host=u.host, port=u.port or 5432,
        database="postgres",
    )
    try:
        await conn.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
        await conn.execute(f'CREATE DATABASE "{name}"')
    finally:
        await conn.close()


def alembic_config(url: str) -> Config:
    """Alembic config aimed at `url` (see the db_url hook in alembic/env.py)."""
    cfg = Config(str(BACKEND_DIR / "alembic.ini"))
    cfg.set_main_option("script_location", str(BACKEND_DIR / "alembic"))
    cfg.attributes["db_url"] = url
    cfg.attributes["connect_args"] = {}
    return cfg


def recreate_and_migrate(url: str, revision: str = "head") -> None:
    """Drop + create the database, then run migrations up to `revision`.

    Must be called outside a running event loop (alembic's env.py uses asyncio.run).
    """
    asyncio.run(_recreate_database(url))
    command.upgrade(alembic_config(url), revision)


# ── Fixtures ──────────────────────────────────────────────────────────────────

@pytest.fixture(scope="session")
def test_db_url() -> str:
    raw = os.environ.get(TEST_DB_ENV)
    if not raw:
        pytest.skip(f"{TEST_DB_ENV} not set")
    return _normalise(raw)


@pytest.fixture(scope="session")
def migrated_db(test_db_url: str) -> str:
    """A fresh database at Alembic head, built once per test session."""
    recreate_and_migrate(test_db_url)
    return test_db_url


@pytest.fixture
async def db_session(migrated_db: str) -> AsyncIterator[AsyncSession]:
    """An AsyncSession whose work is rolled back when the test ends.

    The engine is per-test (NullPool) because pytest-asyncio gives every test its
    own event loop and asyncpg connections can't cross loops.
    """
    engine = create_async_engine(migrated_db, poolclass=NullPool)
    async with engine.connect() as conn:
        outer = await conn.begin()
        session = AsyncSession(
            bind=conn,
            expire_on_commit=False,
            join_transaction_mode="create_savepoint",
        )
        try:
            yield session
        finally:
            await session.close()
            if outer.is_active:
                await outer.rollback()
    await engine.dispose()


@pytest.fixture
async def db_client(db_session: AsyncSession) -> AsyncIterator[httpx.AsyncClient]:
    """HTTP client for the FastAPI app with every get_db wired to `db_session`.

    Startup events (create_all_tables, demo seed) do not run under ASGITransport,
    so the schema is exactly what the migrations produced.
    """
    from app.core.database import get_db as core_get_db
    from app.db.session import get_db as session_get_db
    from app.main import app

    async def _get_db():
        yield db_session

    app.dependency_overrides[core_get_db] = _get_db
    app.dependency_overrides[session_get_db] = _get_db
    try:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://test") as client:
            yield client
    finally:
        app.dependency_overrides.pop(core_get_db, None)
        app.dependency_overrides.pop(session_get_db, None)


@pytest.fixture
async def admin_user(db_session: AsyncSession):
    from tests.db.factories import make_user
    return await make_user(db_session, role="admin", email="admin@test.ejust.edu.eg")


@pytest.fixture
def admin_headers(admin_user) -> dict[str, str]:
    from tests.db.factories import auth_headers_for
    return auth_headers_for(admin_user)
