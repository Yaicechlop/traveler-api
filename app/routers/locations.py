from __future__ import annotations

from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, Response, status

from app.db.pool import get_db_connection
from app.repositories import location_repo
from app.schemas.location import CreateLocationRequest, LocationResponse, UpdateLocationRequest

router = APIRouter(tags=["Locations"])


@router.post(
    "/api/travel-plans/{id}/locations",
    response_model=LocationResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_location(
    id: UUID,
    payload: CreateLocationRequest,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> LocationResponse:
    row = await location_repo.create_location(conn, id, payload)
    return LocationResponse.model_validate(row)


@router.put("/api/locations/{id}", response_model=LocationResponse)
async def update_location(
    id: UUID,
    payload: UpdateLocationRequest,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> LocationResponse:
    row = await location_repo.update_location(conn, id, payload)
    return LocationResponse.model_validate(row)


@router.delete("/api/locations/{id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_location(
    id: UUID,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> Response:
    await location_repo.delete_location(conn, id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
