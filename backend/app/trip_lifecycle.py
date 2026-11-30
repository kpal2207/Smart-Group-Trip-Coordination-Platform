"""Shared rules for determining how a trip has ended."""

from datetime import date
from typing import Literal


def trip_end_reason(
    trip_status: str, end_date: date | None, *, today: date
) -> Literal["host", "scheduled"] | None:
    """Host closure takes precedence. Scheduled trips stay open through their end date."""
    if trip_status == "ended":
        return "host"
    if end_date is not None and end_date < today:
        return "scheduled"
    return None
