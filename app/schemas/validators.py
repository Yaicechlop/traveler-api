from __future__ import annotations

import re
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Annotated, Any

from pydantic import PlainSerializer

ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
CURRENCY_RE = re.compile(r"^[A-Z]{3}$")

MAX_BUDGET = Decimal("99999999.99")

JsonDecimal = Annotated[
    Decimal | None,
    PlainSerializer(lambda v: float(v) if v is not None else None, return_type=float | None),
]


def validate_non_empty_text(value: Any, field_name: str, max_length: int = 200) -> str:
    if not isinstance(value, str):
        raise ValueError(f"{field_name} must be a string")
    if len(value.strip()) == 0:
        raise ValueError(f"{field_name} must not be empty or whitespace")
    if len(value) > max_length:
        raise ValueError(f"{field_name} must be at most {max_length} characters")
    return value


def validate_decimal_value(
    value: Any,
    field_name: str,
    *,
    min_value: Decimal,
    max_value: Decimal,
    max_scale: int,
) -> Decimal | None:
    if value is None:
        return None
    if isinstance(value, bool) or not isinstance(value, (int, float, Decimal)):
        raise ValueError(f"{field_name} must be a number")
    try:
        dec = value if isinstance(value, Decimal) else Decimal(str(value))
    except InvalidOperation as exc:
        raise ValueError(f"{field_name} must be a valid decimal number") from exc

    if not dec.is_finite():
        raise ValueError(f"{field_name} must be a finite number")
    if dec < min_value or dec > max_value:
        raise ValueError(f"{field_name} must be between {min_value} and {max_value}")

    normalized = dec.normalize()
    exponent = normalized.as_tuple().exponent
    if isinstance(exponent, int) and exponent < -max_scale:
        raise ValueError(f"{field_name} must have at most {max_scale} decimal places")
    return dec


def validate_strict_date(value: Any, field_name: str) -> date | None:
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not ISO_DATE_RE.match(value):
        raise ValueError(f"{field_name} must be a valid date in YYYY-MM-DD format")
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError(f"{field_name} must be a valid calendar date") from exc


def validate_strict_datetime(value: Any, field_name: str) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        dt = value
    elif isinstance(value, str):
        raw = value.strip()
        if "T" not in raw and " " not in raw:
            raise ValueError(f"{field_name} must be a valid ISO-8601 date-time")
        if raw.endswith("Z") or raw.endswith("z"):
            raw = raw[:-1] + "+00:00"
        try:
            dt = datetime.fromisoformat(raw)
        except ValueError as exc:
            raise ValueError(f"{field_name} must be a valid ISO-8601 date-time") from exc
    else:
        raise ValueError(f"{field_name} must be an ISO-8601 date-time string")

    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt


def validate_currency(value: Any) -> str:
    if not isinstance(value, str) or not CURRENCY_RE.match(value):
        raise ValueError("currency must be a 3-letter uppercase ISO 4217 code")
    return value
