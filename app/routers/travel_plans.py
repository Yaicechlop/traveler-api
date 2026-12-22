from __future__ import annotations

from uuid import UUID

import asyncpg
from fastapi import APIRouter, Depends, Query, Response, status

from app.db.pool import get_db_connection
from app.repositories import travel_plan_repo
from app.schemas.travel_plan import (
    CreateTravelPlanRequest,
    TravelPlanDetailsResponse,
    TravelPlanResponse,
    TravelPlanSummaryResponse,
    UpdateTravelPlanRequest,
)

router = APIRouter(prefix="/api/travel-plans", tags=["Travel Plans"])


@router.get("", response_model=list[TravelPlanSummaryResponse])
async def list_travel_plans(
    limit: int = Query(default=100, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> list[TravelPlanSummaryResponse]:
    rows = await travel_plan_repo.list_travel_plans(conn, limit=limit, offset=offset)
    return [TravelPlanSummaryResponse.model_validate(row) for row in rows]


@router.post("", response_model=TravelPlanResponse, status_code=status.HTTP_201_CREATED)
async def create_travel_plan(
    payload: CreateTravelPlanRequest,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> TravelPlanResponse:
    row = await travel_plan_repo.create_travel_plan(conn, payload)
    return TravelPlanResponse.model_validate(row)


@router.get("/{id}", response_model=TravelPlanDetailsResponse)
async def get_travel_plan(
    id: UUID,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> TravelPlanDetailsResponse:
    row = await travel_plan_repo.get_travel_plan_with_locations(conn, id)
    return TravelPlanDetailsResponse.model_validate(row)


@router.put("/{id}", response_model=TravelPlanResponse)
async def update_travel_plan(
    id: UUID,
    payload: UpdateTravelPlanRequest,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> TravelPlanResponse:
    row = await travel_plan_repo.update_travel_plan(conn, id, payload)
    return TravelPlanResponse.model_validate(row)


@router.delete("/{id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_travel_plan(
    id: UUID,
    conn: asyncpg.Connection = Depends(get_db_connection),
) -> Response:
    await travel_plan_repo.delete_travel_plan(conn, id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
