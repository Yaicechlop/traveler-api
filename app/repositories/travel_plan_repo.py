from __future__ import annotations

from typing import Any
from uuid import UUID

import asyncpg

from app.errors import NotFoundApiError, ValidationApiError, VersionConflictApiError
from app.schemas.travel_plan import CreateTravelPlanRequest, UpdateTravelPlanRequest


async def list_travel_plans(
    conn: asyncpg.Connection,
    *,
    limit: int = 100,
    offset: int = 0,
) -> list[dict[str, Any]]:
    rows = await conn.fetch(
        """
        SELECT
            tp.id,
            tp.title,
            tp.description,
            tp.start_date,
            tp.end_date,
            tp.budget,
            tp.currency,
            tp.is_public,
            tp.version,
            tp.created_at,
            tp.updated_at,
            COUNT(l.id)::int AS location_count
        FROM travel_plans tp
        LEFT JOIN locations l ON l.travel_plan_id = tp.id
        GROUP BY tp.id
        ORDER BY tp.updated_at DESC, tp.created_at DESC
        LIMIT $1 OFFSET $2
        """,
        limit,
        offset,
    )
    return [dict(row) for row in rows]


async def create_travel_plan(
    conn: asyncpg.Connection,
    payload: CreateTravelPlanRequest,
) -> dict[str, Any]:
    row = await conn.fetchrow(
        """
        INSERT INTO travel_plans (
            title, description, start_date, end_date, budget, currency, is_public
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING
            id, title, description, start_date, end_date, budget,
            currency, is_public, version, created_at, updated_at
        """,
        payload.title,
        payload.description,
        payload.start_date,
        payload.end_date,
        payload.budget,
        payload.currency,
        payload.is_public,
    )
    assert row is not None
    return dict(row)


async def get_travel_plan_with_locations(
    conn: asyncpg.Connection,
    plan_id: UUID,
) -> dict[str, Any]:
    async with conn.transaction(isolation="repeatable_read", readonly=True):
        plan_row = await conn.fetchrow(
            """
            SELECT
                id, title, description, start_date, end_date, budget,
                currency, is_public, version, created_at, updated_at
            FROM travel_plans
            WHERE id = $1
            """,
            plan_id,
        )
        if plan_row is None:
            raise NotFoundApiError("Travel plan")

        location_rows = await conn.fetch(
            """
            SELECT
                id, travel_plan_id, name, address, latitude, longitude,
                visit_order, arrival_date, departure_date, budget, notes, version, created_at
            FROM locations
            WHERE travel_plan_id = $1
            ORDER BY visit_order ASC
            """,
            plan_id,
        )

    plan_dict = dict(plan_row)
    plan_dict["locations"] = [dict(loc) for loc in location_rows]
    return plan_dict


async def update_travel_plan(
    conn: asyncpg.Connection,
    plan_id: UUID,
    payload: UpdateTravelPlanRequest,
) -> dict[str, Any]:
    async with conn.transaction():
        existing = await conn.fetchrow(
            """
            SELECT
                id, title, description, start_date, end_date, budget,
                currency, is_public, version, created_at, updated_at
            FROM travel_plans
            WHERE id = $1
            FOR UPDATE
            """,
            plan_id,
        )
        if existing is None:
            raise NotFoundApiError("Travel plan")

        if existing["version"] != payload.version:
            raise VersionConflictApiError(current_version=existing["version"])

        fields_set = payload.model_fields_set
        title = payload.title
        description = payload.description if "description" in fields_set else existing["description"]
        start_date = payload.start_date if "start_date" in fields_set else existing["start_date"]
        end_date = payload.end_date if "end_date" in fields_set else existing["end_date"]
        budget = payload.budget if "budget" in fields_set else existing["budget"]
        currency = payload.currency if "currency" in fields_set else existing["currency"]
        is_public = payload.is_public if "is_public" in fields_set else existing["is_public"]

        if start_date is not None and end_date is not None and end_date < start_date:
            raise ValidationApiError("end_date must be on or after start_date")

        updated = await conn.fetchrow(
            """
            UPDATE travel_plans
            SET
                title = $1,
                description = $2,
                start_date = $3,
                end_date = $4,
                budget = $5,
                currency = $6,
                is_public = $7,
                version = version + 1
            WHERE id = $8 AND version = $9
            RETURNING
                id, title, description, start_date, end_date, budget,
                currency, is_public, version, created_at, updated_at
            """,
            title,
            description,
            start_date,
            end_date,
            budget,
            currency,
            is_public,
            plan_id,
            payload.version,
        )
        if updated is None:
            current_ver = await conn.fetchval(
                "SELECT version FROM travel_plans WHERE id = $1",
                plan_id,
            )
            if current_ver is None:
                raise NotFoundApiError("Travel plan")
            raise VersionConflictApiError(current_version=current_ver)

        return dict(updated)


async def delete_travel_plan(
    conn: asyncpg.Connection,
    plan_id: UUID,
) -> None:
    deleted_id = await conn.fetchval(
        "DELETE FROM travel_plans WHERE id = $1 RETURNING id",
        plan_id,
    )
    if deleted_id is None:
        raise NotFoundApiError("Travel plan")
