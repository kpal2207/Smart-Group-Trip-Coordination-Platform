"""Shared rules for determining how a trip has ended."""

from datetime import date, datetime, timezone
from typing import Literal

from fastapi import HTTPException, status


def trip_end_reason(
    trip_status: str, end_date: date | None, *, today: date
) -> Literal["host", "scheduled"] | None:
    """Host closure takes precedence. Scheduled trips stay open through their end date."""
    if trip_status == "ended":
        return "host"
    if end_date is not None and end_date < today:
        return "scheduled"
    return None


def trip_has_ended(trip, *, today: date | None = None) -> bool:
    """True when the host ended ``trip`` or its end date has passed (UTC)."""
    today = today or datetime.now(timezone.utc).date()
    return trip_end_reason(trip.trip_status, trip.end_date, today=today) is not None


def require_trip_not_ended(trip, *, detail: str = "This trip has ended and is read-only.") -> None:
    """Reject a write on an ended trip with 409 Conflict."""
    if trip_has_ended(trip):
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=detail)
