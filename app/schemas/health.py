from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel


class DatabaseHealth(BaseModel):
    status: Literal["healthy", "unhealthy"]
    responseTime: float


class HealthCheckResponse(BaseModel):
    status: Literal["healthy", "unhealthy"]
    timestamp: datetime
    uptime: float
    database: DatabaseHealth
