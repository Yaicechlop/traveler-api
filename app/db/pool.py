from __future__ import annotations

from pathlib import Path
from typing import AsyncGenerator

import asyncpg
from fastapi import Request

from app.config import Settings

SCHEMA_PATH = Path(__file__).resolve().parent / "schema.sql"


async def create_db_pool(cfg: Settings) -> asyncpg.Pool:
    pool = await asyncpg.create_pool(
        dsn=cfg.database_dsn,
        min_size=cfg.db_pool_min,
        max_size=cfg.db_pool_max,
        command_timeout=10,
    )
    if cfg.auto_init_schema:
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        async with pool.acquire() as conn:
            await conn.execute(schema_sql)
    return pool


async def get_db_connection(request: Request) -> AsyncGenerator[asyncpg.Connection, None]:
    pool: asyncpg.Pool | None = getattr(request.app.state, "pool", None)
    if pool is None:
        raise RuntimeError("Database pool is not initialized")
    async with pool.acquire() as conn:
        yield conn
