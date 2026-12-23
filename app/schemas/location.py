from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictInt, field_validator, model_validator

from app.schemas.validators import (
    MAX_BUDGET,
    JsonDecimal,
    validate_decimal_value,
    validate_non_empty_text,
    validate_strict_datetime,
)

MIN_LAT = Decimal("-90")
MAX_LAT = Decimal("90")
MIN_LNG = Decimal("-180")
MAX_LNG = Decimal("180")


class CreateLocationRequest(BaseModel):
    name: str
    address: str | None = None
    latitude: Decimal | None = None
    longitude: Decimal | None = None
    arrival_date: datetime | None = None
    departure_date: datetime | None = None
    budget: Decimal | None = None
    notes: str | None = None

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, v: Any) -> str:
        return validate_non_empty_text(v, "name", max_length=200)

    @field_validator("latitude", mode="before")
    @classmethod
    def check_latitude(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "latitude", min_value=MIN_LAT, max_value=MAX_LAT, max_scale=6
        )

    @field_validator("longitude", mode="before")
    @classmethod
    def check_longitude(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "longitude", min_value=MIN_LNG, max_value=MAX_LNG, max_scale=6
        )

    @field_validator("budget", mode="before")
    @classmethod
    def check_budget(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "budget", min_value=Decimal("0"), max_value=MAX_BUDGET, max_scale=2
        )

    @field_validator("arrival_date", mode="before")
    @classmethod
    def check_arrival_date(cls, v: Any) -> datetime | None:
        return validate_strict_datetime(v, "arrival_date")

    @field_validator("departure_date", mode="before")
    @classmethod
    def check_departure_date(cls, v: Any) -> datetime | None:
        return validate_strict_datetime(v, "departure_date")

    @model_validator(mode="after")
    def check_date_range(self) -> "CreateLocationRequest":
        if (
            self.arrival_date is not None
            and self.departure_date is not None
            and self.departure_date < self.arrival_date
        ):
            raise ValueError("departure_date must be on or after arrival_date")
        return self


class UpdateLocationRequest(BaseModel):
    name: str | None = None
    address: str | None = None
    latitude: Decimal | None = None
    longitude: Decimal | None = None
    arrival_date: datetime | None = None
    departure_date: datetime | None = None
    budget: Decimal | None = None
    notes: str | None = None
    version: StrictInt

    @field_validator("name", mode="before")
    @classmethod
    def check_name(cls, v: Any) -> str:
        return validate_non_empty_text(v, "name", max_length=200)

    @field_validator("latitude", mode="before")
    @classmethod
    def check_latitude(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "latitude", min_value=MIN_LAT, max_value=MAX_LAT, max_scale=6
        )

    @field_validator("longitude", mode="before")
    @classmethod
    def check_longitude(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "longitude", min_value=MIN_LNG, max_value=MAX_LNG, max_scale=6
        )

    @field_validator("budget", mode="before")
    @classmethod
    def check_budget(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "budget", min_value=Decimal("0"), max_value=MAX_BUDGET, max_scale=2
        )

    @field_validator("arrival_date", mode="before")
    @classmethod
    def check_arrival_date(cls, v: Any) -> datetime | None:
        return validate_strict_datetime(v, "arrival_date")

    @field_validator("departure_date", mode="before")
    @classmethod
    def check_departure_date(cls, v: Any) -> datetime | None:
        return validate_strict_datetime(v, "departure_date")

    @field_validator("version")
    @classmethod
    def check_version(cls, v: int) -> int:
        if v < 1:
            raise ValueError("version must be at least 1")
        return v

    @model_validator(mode="after")
    def check_date_range(self) -> "UpdateLocationRequest":
        if (
            self.arrival_date is not None
            and self.departure_date is not None
            and self.departure_date < self.arrival_date
        ):
            raise ValueError("departure_date must be on or after arrival_date")
        return self


class LocationResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    travel_plan_id: UUID
    name: str
    address: str | None = None
    latitude: JsonDecimal = None
    longitude: JsonDecimal = None
    visit_order: int
    arrival_date: datetime | None = None
    departure_date: datetime | None = None
    budget: JsonDecimal = None
    notes: str | None = None
    version: int
    created_at: datetime
