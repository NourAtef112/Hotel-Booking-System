import os

from fastapi import FastAPI
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from app.api.v1 import api_router
from app.api.v1.payment_router import router as payment_router
from app.api.v1.ws_availability import router as ws_router
from app.api.admin_routes import router as admin_router
from app.api.admin_audit import router as audit_router
from app.api.admin_staff import router as staff_router
from app.api.admin_front_desk import router as front_desk_router
from app.api.admin_housekeeping import router as housekeeping_router
from app.api.admin_room_blocks import router as room_blocks_router
from app.api.admin_live import router as live_router
from app.api.admin_search import router as search_router
from app.api.admin_stats import router as stats_router
from app.api.admin_reports import router as reports_router
from app.api.admin_folio import router as folio_router
from app.api.admin_guests import router as guests_router
from app.api.admin_maintenance import router as maintenance_router
from app.api.admin_guest_messages import router as guest_messages_router
from app.api.admin_night_audit import router as night_audit_router
from app.services import live_events
from app.core.config import settings
from app.core.database import AsyncSessionLocal, create_all_tables
from app.mocks.seed_rooms import run_seed
from app.core.errors import generic_exception_handler, validation_exception_handler

_is_prod = settings.ENVIRONMENT.lower() == "production"

app = FastAPI(
    title="University Guest Housing API",
    version="1.0.0",
    # Interactive API docs are for development; hide them on the production server.
    docs_url=None if _is_prod else "/docs",
    redoc_url=None if _is_prod else "/redoc",
    openapi_url=None if _is_prod else "/openapi.json",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.add_exception_handler(RequestValidationError, validation_exception_handler)
app.add_exception_handler(Exception, generic_exception_handler)

app.include_router(api_router, prefix="/api/v1")
app.include_router(ws_router)
app.include_router(admin_router, prefix="/api/admin", tags=["admin"])
app.include_router(staff_router, prefix="/api/admin")
app.include_router(audit_router, prefix="/api/admin")
app.include_router(front_desk_router, prefix="/api/admin")
app.include_router(housekeeping_router, prefix="/api/admin")
app.include_router(room_blocks_router, prefix="/api/admin")
app.include_router(live_router, prefix="/api/admin")
app.include_router(search_router, prefix="/api/admin")
app.include_router(stats_router, prefix="/api/admin")
app.include_router(reports_router, prefix="/api/admin")
app.include_router(folio_router, prefix="/api/admin")
app.include_router(guests_router, prefix="/api/admin")
app.include_router(maintenance_router, prefix="/api/admin")
app.include_router(guest_messages_router, prefix="/api/admin")
app.include_router(night_audit_router, prefix="/api/admin")
if settings.PAYMENTS_ENABLED:
    app.include_router(payment_router)


@app.on_event("startup")
async def on_startup() -> None:
    await create_all_tables()
    if settings.SEED_DEMO_DATA:
        async with AsyncSessionLocal() as session:
            await run_seed(session)


@app.on_event("shutdown")
async def on_shutdown() -> None:
    await live_events.hub.stop()


@app.get("/health", tags=["health"])
async def health() -> dict:
    return {"status": "ok"}


# mount static directory — only if it exists (allows running without the dir)
_static_dir = os.path.join(os.path.dirname(__file__), "..", "static")
if os.path.isdir(_static_dir):
    app.mount("/static", StaticFiles(directory=_static_dir), name="static")
