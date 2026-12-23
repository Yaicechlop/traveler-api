from __future__ import annotations

import logging
from datetime import datetime, timezone
from typing import Any

import asyncpg
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

logger = logging.getLogger(__name__)


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


class ApiError(Exception):
    def __init__(
        self,
        status_code: int,
        error: str,
        details: list[str] | None = None,
    ) -> None:
        super().__init__(error)
        self.status_code = status_code
        self.error = error
        self.details = details


class ValidationApiError(ApiError):
    def __init__(self, details: list[str] | str) -> None:
        detail_list = [details] if isinstance(details, str) else details
        super().__init__(status_code=400, error="Validation error", details=detail_list)


class NotFoundApiError(ApiError):
    def __init__(self, resource: str = "Resource") -> None:
        super().__init__(status_code=404, error=f"{resource} not found")


class VersionConflictApiError(ApiError):
    def __init__(self, current_version: int, resource: str = "Travel plan") -> None:
        super().__init__(
            status_code=409,
            error=f"Conflict: {resource} was modified by another user",
        )
        self.current_version = current_version


def _format_validation_errors(errors: list[dict[str, Any]]) -> list[str]:
    details: list[str] = []
    for err in errors:
        loc = [str(part) for part in err.get("loc", ()) if part != "body"]
        msg = err.get("msg", "Invalid value")
        if msg.startswith("Value error, "):
            msg = msg[len("Value error, ") :]
        if loc:
            details.append(f"{'.'.join(loc)}: {msg}")
        else:
            details.append(msg)
    return details


def register_exception_handlers(app: FastAPI) -> None:
    @app.exception_handler(RequestValidationError)
    async def request_validation_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        details = _format_validation_errors(list(exc.errors()))
        return JSONResponse(
            status_code=400,
            content={
                "error": "Validation error",
                "details": details,
                "timestamp": utc_now_iso(),
            },
        )

    @app.exception_handler(VersionConflictApiError)
    async def conflict_error_handler(
        request: Request, exc: VersionConflictApiError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=409,
            content={
                "error": exc.error,
                "current_version": exc.current_version,
                "message": "Please refresh and try again",
            },
        )

    @app.exception_handler(ApiError)
    async def api_error_handler(request: Request, exc: ApiError) -> JSONResponse:
        body: dict[str, Any] = {
            "error": exc.error,
            "timestamp": utc_now_iso(),
        }
        if exc.details is not None:
            body["details"] = exc.details
        return JSONResponse(status_code=exc.status_code, content=body)

    @app.exception_handler(asyncpg.CheckViolationError)
    async def pg_check_violation_handler(
        request: Request, exc: asyncpg.CheckViolationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={
                "error": "Validation error",
                "details": [exc.constraint_name or str(exc)],
                "timestamp": utc_now_iso(),
            },
        )

    @app.exception_handler(asyncpg.NumericValueOutOfRangeError)
    async def pg_numeric_overflow_handler(
        request: Request, exc: asyncpg.NumericValueOutOfRangeError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=400,
            content={
                "error": "Validation error",
                "details": ["Numeric value out of range"],
                "timestamp": utc_now_iso(),
            },
        )

    @app.exception_handler(asyncpg.ForeignKeyViolationError)
    async def pg_fk_violation_handler(
        request: Request, exc: asyncpg.ForeignKeyViolationError
    ) -> JSONResponse:
        return JSONResponse(
            status_code=404,
            content={
                "error": "Referenced resource not found",
                "timestamp": utc_now_iso(),
            },
        )

    @app.exception_handler(StarletteHTTPException)
    async def http_exception_handler(
        request: Request, exc: StarletteHTTPException
    ) -> JSONResponse:
        return JSONResponse(
            status_code=exc.status_code,
            content={
                "error": str(exc.detail),
                "timestamp": utc_now_iso(),
            },
        )

    @app.exception_handler(Exception)
    async def unhandled_exception_handler(
        request: Request, exc: Exception
    ) -> JSONResponse:
        logger.exception("Unhandled error while processing %s %s", request.method, request.url)
        return JSONResponse(
            status_code=500,
            content={
                "error": "Internal server error",
                "timestamp": utc_now_iso(),
            },
        )
