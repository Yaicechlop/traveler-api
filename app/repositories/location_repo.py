from __future__ import annotations

from typing import Any
from uuid import UUID

import asyncpg

from app.errors import NotFoundApiError, ValidationApiError, VersionConflictApiError
from app.schemas.location import CreateLocationRequest, UpdateLocationRequest


async def create_location(
    conn: asyncpg.Connection,
    plan_id: UUID,
    payload: CreateLocationRequest,
) -> dict[str, Any]:
    async with conn.transaction():
        plan_exists = await conn.fetchval(
            "SELECT id FROM travel_plans WHERE id = $1 FOR UPDATE",
            plan_id,
        )
        if plan_exists is None:
            raise NotFoundApiError("Travel plan")

        row = await conn.fetchrow(
            """
            INSERT INTO locations (
                travel_plan_id, name, address, latitude, longitude,
                arrival_date, departure_date, budget, notes
            )
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
            RETURNING
                id, travel_plan_id, name, address, latitude, longitude,
                visit_order, arrival_date, departure_date, budget, notes, version, created_at
            """,
            plan_id,
            payload.name,
            payload.address,
            payload.latitude,
            payload.longitude,
            payload.arrival_date,
            payload.departure_date,
            payload.budget,
            payload.notes,
        )
        assert row is not None
        return dict(row)


async def update_location(
    conn: asyncpg.Connection,
    location_id: UUID,
    payload: UpdateLocationRequest,
) -> dict[str, Any]:
    async with conn.transaction():
        existing = await conn.fetchrow(
            """
            SELECT
                id, travel_plan_id, name, address, latitude, longitude,
                visit_order, arrival_date, departure_date, budget, notes, version, created_at
            FROM locations
            WHERE id = $1
            FOR UPDATE
            """,
            location_id,
        )
        if existing is None:
            raise NotFoundApiError("Location")

        if existing["version"] != payload.version:
            raise VersionConflictApiError(
                current_version=existing["version"],
                resource="Location",
            )

        fields_set = payload.model_fields_set
        name = payload.name if "name" in fields_set else existing["name"]
        address = payload.address if "address" in fields_set else existing["address"]
        latitude = payload.latitude if "latitude" in fields_set else existing["latitude"]
        longitude = payload.longitude if "longitude" in fields_set else existing["longitude"]
        arrival_date = (
            payload.arrival_date if "arrival_date" in fields_set else existing["arrival_date"]
        )
        departure_date = (
            payload.departure_date if "departure_date" in fields_set else existing["departure_date"]
        )
        budget = payload.budget if "budget" in fields_set else existing["budget"]
        notes = payload.notes if "notes" in fields_set else existing["notes"]

        if (
            arrival_date is not None
            and departure_date is not None
            and departure_date < arrival_date
        ):
            raise ValidationApiError("departure_date must be on or after arrival_date")

        updated = await conn.fetchrow(
            """
            UPDATE locations
            SET
                name = $1,
                address = $2,
                latitude = $3,
                longitude = $4,
                arrival_date = $5,
                departure_date = $6,
                budget = $7,
                notes = $8,
                version = version + 1
            WHERE id = $9 AND version = $10
            RETURNING
                id, travel_plan_id, name, address, latitude, longitude,
                visit_order, arrival_date, departure_date, budget, notes, version, created_at
            """,
            name,
            address,
            latitude,
            longitude,
            arrival_date,
            departure_date,
            budget,
            notes,
            location_id,
            payload.version,
        )
        if updated is None:
            current_ver = await conn.fetchval(
                "SELECT version FROM locations WHERE id = $1",
                location_id,
            )
            if current_ver is None:
                raise NotFoundApiError("Location")
            raise VersionConflictApiError(
                current_version=current_ver,
                resource="Location",
            )

        return dict(updated)


async def delete_location(
    conn: asyncpg.Connection,
    location_id: UUID,
) -> None:
    deleted_id = await conn.fetchval(
        "DELETE FROM locations WHERE id = $1 RETURNING id",
        location_id,
    )
    if deleted_id is None:
        raise NotFoundApiError("Location")
