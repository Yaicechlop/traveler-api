from __future__ import annotations

import time
from contextlib import asynccontextmanager
from typing import AsyncGenerator

from fastapi import FastAPI

from app.config import Settings, settings
from app.db.pool import create_db_pool
from app.errors import register_exception_handlers
from app.routers import health, locations, travel_plans


def create_app(cfg: Settings | None = None) -> FastAPI:
    app_settings = cfg or settings

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
        app.state.started_at = time.monotonic()
        app.state.pool = await create_db_pool(app_settings)
        try:
            yield
        finally:
            pool = getattr(app.state, "pool", None)
            if pool is not None:
                await pool.close()
                app.state.pool = None

    app = FastAPI(
        title="Travel Planner API",
        description="Simple REST API for planning travel itineraries with locations",
        version="1.0.0",
        lifespan=lifespan,
    )

    register_exception_handlers(app)
    app.include_router(travel_plans.router)
    app.include_router(locations.router)
    app.include_router(health.router)
    return app


app = create_app()
