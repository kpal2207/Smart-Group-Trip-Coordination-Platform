"""Shared rules for determining whether a trip has ended."""

from datetime import date


def is_trip_ended(trip_status: str, end_date: date | None, *, today: date) -> bool:
    """A host-ended trip is closed immediately, and its scheduled end date is inclusive."""
    return trip_status == "ended" or (end_date is not None and end_date < today)
