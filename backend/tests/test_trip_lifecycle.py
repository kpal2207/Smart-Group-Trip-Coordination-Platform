"""Unit tests for the shared trip-ending rules in app.trip_lifecycle."""

from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.trip_lifecycle import require_trip_not_ended, trip_end_reason, trip_has_ended

TODAY = date(2026, 12, 3)


@pytest.mark.parametrize("trip_status, end_date, expected", [
    ("ended", TODAY + timedelta(days=5), "host"),         # host closure wins over a future end date
    ("ended", None, "host"),
    ("active", TODAY - timedelta(days=1), "scheduled"),   # end date has passed
    ("active", TODAY, None),                              # still open on its last day
    ("active", TODAY + timedelta(days=1), None),
    ("active", None, None),                               # no end date: never ends by schedule
])
def test_trip_end_reason(trip_status, end_date, expected):
    assert trip_end_reason(trip_status, end_date, today=TODAY) == expected


def test_trip_has_ended_uses_the_given_day():
    trip = SimpleNamespace(trip_status="active", end_date=TODAY)
    assert trip_has_ended(trip, today=TODAY) is False
    assert trip_has_ended(trip, today=TODAY + timedelta(days=1)) is True


def test_require_trip_not_ended_rejects_with_the_default_message():
    trip = SimpleNamespace(trip_status="ended", end_date=None)
    with pytest.raises(HTTPException) as caught:
        require_trip_not_ended(trip)
    assert caught.value.status_code == 409
    assert caught.value.detail == "This trip has ended and is read-only."


def test_require_trip_not_ended_allows_an_open_trip():
    trip = SimpleNamespace(trip_status="active", end_date=None)
    assert require_trip_not_ended(trip) is None
