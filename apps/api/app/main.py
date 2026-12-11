"""FastAPI application factory. Run with `uvicorn --factory app.main:create_app`."""

from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.clock import clock
from app.core.errors import install_error_handlers
from app.core.logging import configure_logging
from app.core.middleware import (
    BodySizeLimitMiddleware,
    RequestContextMiddleware,
    SecurityHeadersMiddleware,
)
from app.db.session import get_engine
from app.dispatch.sweeper import Sweeper
from app.media import routes as media_routes
from app.routes import auth, catalog, contractor, dispatch, health, workorders
from app.settings import TEST_CLOCK_ENVS, Settings, get_settings


def create_app(settings: Settings | None = None, *, schema_only: bool = False) -> FastAPI:
    """Build the app from settings (read from the environment when not given).

    Startup fails if `ENV` is unset, `JWT_SECRET` is weak, or `FAKE_CLOCK=1` is combined with an
    `ENV` outside {local, test, ci} (D10 H-7, NFR-6). `schema_only` builds the route table without
    any settings, for the OpenAPI export.
    """
    if not schema_only:
        settings = settings or get_settings()
    # No interactive docs or schema endpoints in production (attack-surface reduction). Staging
    # keeps /openapi.json because the ZAP API scan and schemathesis read it (security.yml).
    docs_off = settings is not None and settings.env == "production"
    app = FastAPI(
        lifespan=_lifespan,
        title="InsmartFix API",
        version="1.0.0",
        description="Contract: docs/specs/INSMARTFIX_V1_SPEC.md §5.",
        docs_url=None if docs_off else "/docs",
        redoc_url=None if docs_off else "/redoc",
        openapi_url=None if docs_off else "/openapi.json",
    )
    install_error_handlers(app)
    for module in (health, auth, contractor, workorders, catalog, dispatch):
        app.include_router(module.router)
    app.include_router(media_routes.router)
    if schema_only:
        return app

    settings = settings or get_settings()
    app.state.settings = settings
    app.dependency_overrides[get_settings] = lambda: settings
    configure_logging(settings.log_level)

    if settings.fake_clock:
        if settings.env not in TEST_CLOCK_ENVS:  # also refused by Settings; belt and braces
            raise RuntimeError("FAKE_CLOCK=1 is not allowed in ENV=" + settings.env)
        from app.testing import clock_routes

        app.include_router(clock_routes.router)
    clock.enable_fake(settings.test_clock_enabled)

    # Outermost first: request id wraps everything so even 413s and CORS rejections are logged.
    app.add_middleware(BodySizeLimitMiddleware)
    if settings.cors_origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origins,
            allow_credentials=False,
            allow_methods=["GET", "POST"],
            allow_headers=["Authorization", "Content-Type", "Idempotency-Key", "X-Request-ID"],
            expose_headers=["X-Request-ID"],
        )
    app.add_middleware(RequestContextMiddleware)
    app.add_middleware(SecurityHeadersMiddleware, hsts=settings.env in {"staging", "production"})
    return app


@asynccontextmanager
async def _lifespan(app: FastAPI) -> AsyncIterator[None]:
    """Start the SLA sweeper (FR-5.2) for the app's lifetime when enabled and on Postgres."""
    settings: Settings | None = getattr(app.state, "settings", None)
    sweeper = None
    if settings and settings.sweeper_enabled and settings.database_url.startswith("postgresql"):
        sweeper = Sweeper(get_engine(settings.database_url), settings.sweeper_interval_seconds)
        sweeper.start()
    try:
        yield
    finally:
        if sweeper is not None:
            sweeper.stop()
