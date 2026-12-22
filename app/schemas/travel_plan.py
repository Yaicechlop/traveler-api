from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

from pydantic import BaseModel, ConfigDict, StrictBool, StrictInt, field_validator, model_validator

from app.schemas.location import LocationResponse
from app.schemas.validators import (
    MAX_BUDGET,
    JsonDecimal,
    validate_currency,
    validate_decimal_value,
    validate_non_empty_text,
    validate_strict_date,
)


class CreateTravelPlanRequest(BaseModel):
    title: str
    description: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    budget: Decimal | None = None
    currency: str = "USD"
    is_public: StrictBool = False

    @field_validator("title", mode="before")
    @classmethod
    def check_title(cls, v: Any) -> str:
        return validate_non_empty_text(v, "title", max_length=200)

    @field_validator("start_date", mode="before")
    @classmethod
    def check_start_date(cls, v: Any) -> date | None:
        return validate_strict_date(v, "start_date")

    @field_validator("end_date", mode="before")
    @classmethod
    def check_end_date(cls, v: Any) -> date | None:
        return validate_strict_date(v, "end_date")

    @field_validator("budget", mode="before")
    @classmethod
    def check_budget(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "budget", min_value=Decimal("0"), max_value=MAX_BUDGET, max_scale=2
        )

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: Any) -> str:
        return validate_currency(v)

    @model_validator(mode="after")
    def check_date_range(self) -> "CreateTravelPlanRequest":
        if (
            self.start_date is not None
            and self.end_date is not None
            and self.end_date < self.start_date
        ):
            raise ValueError("end_date must be on or after start_date")
        return self


class UpdateTravelPlanRequest(BaseModel):
    title: str
    description: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    budget: Decimal | None = None
    currency: str | None = None
    is_public: StrictBool | None = None
    version: StrictInt

    @field_validator("title", mode="before")
    @classmethod
    def check_title(cls, v: Any) -> str:
        return validate_non_empty_text(v, "title", max_length=200)

    @field_validator("start_date", mode="before")
    @classmethod
    def check_start_date(cls, v: Any) -> date | None:
        return validate_strict_date(v, "start_date")

    @field_validator("end_date", mode="before")
    @classmethod
    def check_end_date(cls, v: Any) -> date | None:
        return validate_strict_date(v, "end_date")

    @field_validator("budget", mode="before")
    @classmethod
    def check_budget(cls, v: Any) -> Decimal | None:
        return validate_decimal_value(
            v, "budget", min_value=Decimal("0"), max_value=MAX_BUDGET, max_scale=2
        )

    @field_validator("currency", mode="before")
    @classmethod
    def check_currency(cls, v: Any) -> str:
        return validate_currency(v)

    @field_validator("is_public", mode="before")
    @classmethod
    def check_is_public(cls, v: Any) -> bool:
        if not isinstance(v, bool):
            raise ValueError("is_public must be a boolean")
        return v

    @field_validator("version")
    @classmethod
    def check_version(cls, v: int) -> int:
        if v < 1:
            raise ValueError("version must be at least 1")
        return v

    @model_validator(mode="after")
    def check_date_range(self) -> "UpdateTravelPlanRequest":
        if (
            self.start_date is not None
            and self.end_date is not None
            and self.end_date < self.start_date
        ):
            raise ValueError("end_date must be on or after start_date")
        return self


class TravelPlanResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    title: str
    description: str | None = None
    start_date: date | None = None
    end_date: date | None = None
    budget: JsonDecimal = None
    currency: str
    is_public: bool
    version: int
    created_at: datetime
    updated_at: datetime


class TravelPlanSummaryResponse(TravelPlanResponse):
    location_count: int


class TravelPlanDetailsResponse(TravelPlanResponse):
    locations: list[LocationResponse]
