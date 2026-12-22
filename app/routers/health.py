from __future__ import annotations

import asyncio
import time
from datetime import datetime, timezone

import asyncpg
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

from app.schemas.health import DatabaseHealth, HealthCheckResponse

router = APIRouter(tags=["System"])


@router.get("/health", response_model=HealthCheckResponse)
async def health_check(request: Request) -> JSONResponse:
    started_at: float = getattr(request.app.state, "started_at", time.monotonic())
    uptime_ms = round((time.monotonic() - started_at) * 1000.0, 2)
    now = datetime.now(timezone.utc)

    pool: asyncpg.Pool | None = getattr(request.app.state, "pool", None)
    db_start = time.perf_counter()
    db_healthy = False

    if pool is not None:
        try:
            async with asyncio.timeout(2.0):
                async with pool.acquire() as conn:
                    await conn.fetchval("SELECT 1")
            db_healthy = True
        except Exception:
            db_healthy = False

    db_response_ms = round((time.perf_counter() - db_start) * 1000.0, 2)
    status_str = "healthy" if db_healthy else "unhealthy"
    http_status = 200 if db_healthy else 503

    payload = HealthCheckResponse(
        status=status_str,
        timestamp=now,
        uptime=uptime_ms,
        database=DatabaseHealth(status=status_str, responseTime=db_response_ms),
    )
    return JSONResponse(status_code=http_status, content=payload.model_dump(mode="json"))
