from __future__ import annotations

import asyncio
import os
import time
from typing import AsyncGenerator

import httpx
import pytest
import pytest_asyncio

from app.main import create_app

BASE_URL = os.getenv("TEST_BASE_URL", "http://127.0.0.1:4567")


@pytest_asyncio.fixture
async def client() -> AsyncGenerator[httpx.AsyncClient, None]:
    async with httpx.AsyncClient(base_url=BASE_URL, timeout=10.0) as ac:
        yield ac


@pytest.mark.asyncio
async def test_health_healthy(client: httpx.AsyncClient) -> None:
    resp = await client.get("/health")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "healthy"
    assert "timestamp" in body
    assert isinstance(body["uptime"], (int, float)) and body["uptime"] >= 0
    assert body["database"]["status"] == "healthy"
    assert isinstance(body["database"]["responseTime"], (int, float))
    assert body["database"]["responseTime"] >= 0


@pytest.mark.asyncio
async def test_health_unhealthy_when_db_unavailable() -> None:
    class FailingPool:
        def acquire(self):
            raise ConnectionError("PostgreSQL unreachable")

    test_app = create_app()
    test_app.state.started_at = time.monotonic()
    test_app.state.pool = FailingPool()

    transport = httpx.ASGITransport(app=test_app)
    async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as ac:
        resp = await ac.get("/health")

    assert resp.status_code == 503
    body = resp.json()
    assert body["status"] == "unhealthy"
    assert "timestamp" in body
    assert body["database"]["status"] == "unhealthy"
    assert isinstance(body["database"]["responseTime"], (int, float))


@pytest.mark.asyncio
async def test_list_travel_plans_with_location_count_and_pagination(
    client: httpx.AsyncClient,
) -> None:
    created_ids: list[str] = []
    try:
        for i in range(3):
            r = await client.post(
                "/api/travel-plans",
                json={"title": f"List Test Plan {i}", "budget": 100.0 + i},
            )
            assert r.status_code == 201
            created_ids.append(r.json()["id"])

        # Add 2 locations to the first plan
        for loc_name in ("Stop 1", "Stop 2"):
            lr = await client.post(
                f"/api/travel-plans/{created_ids[0]}/locations",
                json={"name": loc_name},
            )
            assert lr.status_code == 201

        list_resp = await client.get("/api/travel-plans")
        assert list_resp.status_code == 200
        plans = list_resp.json()
        assert isinstance(plans, list)

        by_id = {p["id"]: p for p in plans}
        assert created_ids[0] in by_id
        assert by_id[created_ids[0]]["location_count"] == 2
        assert by_id[created_ids[1]]["location_count"] == 0

        # Pagination query parameters
        page_resp = await client.get("/api/travel-plans", params={"limit": 2, "offset": 0})
        assert page_resp.status_code == 200
        assert len(page_resp.json()) <= 2
    finally:
        for pid in created_ids:
            await client.delete(f"/api/travel-plans/{pid}")


@pytest.mark.asyncio
async def test_concurrent_optimistic_locking_updates(client: httpx.AsyncClient) -> None:
    create_resp = await client.post(
        "/api/travel-plans",
        json={
            "title": "Concurrent Update Plan",
            "currency": "EUR",
            "is_public": True,
            "budget": 500.00,
        },
    )
    assert create_resp.status_code == 201
    plan = create_resp.json()
    plan_id = plan["id"]

    try:
        workers = 10

        async def attempt_update(idx: int) -> httpx.Response:
            return await client.put(
                f"/api/travel-plans/{plan_id}",
                json={
                    "title": f"Winner Attempt {idx}",
                    "budget": 500.00 + idx,
                    "version": 1,
                },
            )

        responses = await asyncio.gather(*(attempt_update(i) for i in range(workers)))
        statuses = [r.status_code for r in responses]

        assert statuses.count(200) == 1, f"Expected exactly 1 winner, got {statuses}"
        assert statuses.count(409) == workers - 1, f"Expected {workers - 1} conflicts, got {statuses}"

        winner = next(r.json() for r in responses if r.status_code == 200)
        assert winner["version"] == 2
        # Omitted fields on PUT must be preserved
        assert winner["currency"] == "EUR"
        assert winner["is_public"] is True

        for r in responses:
            if r.status_code == 409:
                err = r.json()
                assert "Conflict" in err["error"]
                assert err["current_version"] == 2
    finally:
        await client.delete(f"/api/travel-plans/{plan_id}")


@pytest.mark.asyncio
async def test_concurrent_location_auto_ordering(client: httpx.AsyncClient) -> None:
    create_resp = await client.post(
        "/api/travel-plans",
        json={"title": "Concurrent Locations Plan"},
    )
    assert create_resp.status_code == 201
    plan_id = create_resp.json()["id"]

    try:
        count = 12

        async def add_location(idx: int) -> httpx.Response:
            return await client.post(
                f"/api/travel-plans/{plan_id}/locations",
                json={"name": f"Concurrent Stop {idx}", "budget": 10.50},
            )

        responses = await asyncio.gather(*(add_location(i) for i in range(count)))
        statuses = [r.status_code for r in responses]
        assert all(s == 201 for s in statuses), f"Unexpected statuses: {statuses}"

        orders = sorted(r.json()["visit_order"] for r in responses)
        assert orders == list(range(1, count + 1))

        details_resp = await client.get(f"/api/travel-plans/{plan_id}")
        assert details_resp.status_code == 200
        locations = details_resp.json()["locations"]
        assert len(locations) == count
        assert [loc["visit_order"] for loc in locations] == list(range(1, count + 1))
    finally:
        await client.delete(f"/api/travel-plans/{plan_id}")


@pytest.mark.asyncio
async def test_partial_update_cross_field_dates_and_edge_cases(
    client: httpx.AsyncClient,
) -> None:
    # Invalid UUID in path -> 400 Validation error
    bad_uuid_resp = await client.get("/api/travel-plans/not-a-uuid")
    assert bad_uuid_resp.status_code == 400
    assert "Validation error" in bad_uuid_resp.json()["error"]

    # DELETE non-existent plan/location -> 404
    missing_uuid = "00000000-0000-0000-0000-000000000000"
    assert (await client.delete(f"/api/travel-plans/{missing_uuid}")).status_code == 404
    assert (await client.delete(f"/api/locations/{missing_uuid}")).status_code == 404

    # Create plan with start_date and test partial PUT with end_date < existing start_date
    t0 = time.perf_counter()
    create_resp = await client.post(
        "/api/travel-plans",
        json={
            "title": "Date Validation Plan",
            "start_date": "2025-07-10",
            "end_date": "2025-07-20",
        },
    )
    elapsed_ms = (time.perf_counter() - t0) * 1000
    assert create_resp.status_code == 201
    assert elapsed_ms < 200.0, f"POST took {elapsed_ms:.1f}ms (>= 200ms)"

    plan_id = create_resp.json()["id"]
    try:
        bad_plan_update = await client.put(
            f"/api/travel-plans/{plan_id}",
            json={"title": "Date Validation Plan", "end_date": "2025-07-01", "version": 1},
        )
        assert bad_plan_update.status_code == 400
        assert "Validation error" in bad_plan_update.json()["error"]

        loc_resp = await client.post(
            f"/api/travel-plans/{plan_id}/locations",
            json={
                "name": "Museum",
                "arrival_date": "2025-07-11T10:00:00Z",
                "departure_date": "2025-07-11T15:00:00Z",
            },
        )
        assert loc_resp.status_code == 201
        loc_data = loc_resp.json()
        assert loc_data["version"] == 1
        loc_id = loc_data["id"]

        # Partial location update setting departure_date before existing arrival_date
        bad_loc_update = await client.put(
            f"/api/locations/{loc_id}",
            json={"departure_date": "2025-07-11T09:00:00Z", "version": loc_data["version"]},
        )
        assert bad_loc_update.status_code == 400
        assert "Validation error" in bad_loc_update.json()["error"]
    finally:
        await client.delete(f"/api/travel-plans/{plan_id}")


@pytest.mark.asyncio
async def test_concurrent_location_optimistic_locking_updates(
    client: httpx.AsyncClient,
) -> None:
    plan_resp = await client.post(
        "/api/travel-plans",
        json={"title": "Concurrent Location Update Plan"},
    )
    assert plan_resp.status_code == 201
    plan_id = plan_resp.json()["id"]

    try:
        loc_resp = await client.post(
            f"/api/travel-plans/{plan_id}/locations",
            json={
                "name": "Original Landmark",
                "address": "1 Main Plaza",
                "budget": 50.00,
                "notes": "Initial notes",
            },
        )
        assert loc_resp.status_code == 201
        location = loc_resp.json()
        location_id = location["id"]
        assert location["version"] == 1

        payloads = [
            {
                "name": "Client A Update",
                "budget": 75.00,
                "version": 1,
            },
            {
                "name": "Client B Update",
                "notes": "Updated by client B",
                "version": 1,
            },
        ]

        responses = await asyncio.gather(
            *(client.put(f"/api/locations/{location_id}", json=body) for body in payloads)
        )
        statuses = [r.status_code for r in responses]
        assert statuses.count(200) == 1, f"Expected exactly 1 winner, got {statuses}"
        assert statuses.count(409) == 1, f"Expected exactly 1 conflict, got {statuses}"

        winner = next(r.json() for r in responses if r.status_code == 200)
        conflict = next(r.json() for r in responses if r.status_code == 409)

        assert winner["version"] == 2
        assert winner["address"] == "1 Main Plaza"
        assert "Conflict" in conflict["error"]
        assert conflict["current_version"] == 2

        # Verify persisted state matches the winning update without data loss
        details_resp = await client.get(f"/api/travel-plans/{plan_id}")
        assert details_resp.status_code == 200
        locations = details_resp.json()["locations"]
        assert len(locations) == 1
        persisted = locations[0]
        assert persisted["id"] == location_id
        assert persisted["version"] == 2
        assert persisted["name"] == winner["name"]
        assert persisted["budget"] == winner["budget"]
        assert persisted["notes"] == winner["notes"]
        assert persisted["address"] == "1 Main Plaza"

        # Verify subsequent stale-version update fails with 409 and preserves winner
        stale_resp = await client.put(
            f"/api/locations/{location_id}",
            json={"name": "Late Stale Update", "version": 1},
        )
        assert stale_resp.status_code == 409
        assert stale_resp.json()["current_version"] == 2

        # Verify update with current version succeeds and increments version
        refresh_resp = await client.put(
            f"/api/locations/{location_id}",
            json={"notes": "Post-refresh update", "version": 2},
        )
        assert refresh_resp.status_code == 200
        assert refresh_resp.json()["version"] == 3
        assert refresh_resp.json()["name"] == winner["name"]
        assert refresh_resp.json()["notes"] == "Post-refresh update"
    finally:
        await client.delete(f"/api/travel-plans/{plan_id}")
