"""Tests for Sprint 3 Trip model fields, constraints, and schema serialization.

Covers:
- Default trip_status ('active')
- Optional meeting point name, lat, lng, and rsvp_deadline
- TripResponse serialization of new fields
- MeetingPointUpdate schema validation
- Migration and GOASP2DM data preservation
"""

from datetime import datetime, timedelta, timezone
import pytest
from pydantic import ValidationError

from app.models.sos import SOSAlert
from app.models.trip import Trip, TripMember, TripStatus
from app.schemas.trip import MeetingPointUpdate, TripResponse
from scripts.verify_sprint3_migration import run_verification


def test_trip_model_default_status(db, test_user):
    """New trips default to trip_status='active' and null meeting point fields."""
    trip = Trip(
        title="Test Sprint 3 Trip",
        description="Testing Sprint 3 model fields",
        destination="Goa",
        start_date=datetime(2026, 12, 1).date(),
        end_date=datetime(2026, 12, 5).date(),
        host_id=test_user.id,
        trip_code="SP3TEST1",
    )
    db.add(trip)
    db.commit()
    db.refresh(trip)

    assert trip.trip_status == "active"
    assert trip.meeting_point_name is None
    assert trip.meeting_point_lat is None
    assert trip.meeting_point_lng is None
    assert trip.rsvp_deadline is None


def test_trip_model_meeting_point_and_rsvp_update(db, test_user):
    """Host can update meeting point and RSVP deadline."""
    deadline = datetime(2026, 11, 30, 18, 0, tzinfo=timezone.utc)
    trip = Trip(
        title="Test Sprint 3 Trip 2",
        description="Testing update",
        destination="Goa",
        start_date=datetime(2026, 12, 1).date(),
        end_date=datetime(2026, 12, 5).date(),
        host_id=test_user.id,
        trip_code="SP3TEST2",
        meeting_point_name="Vadodara Central Bus Station",
        meeting_point_lat=22.3105,
        meeting_point_lng=73.1812,
        rsvp_deadline=deadline,
        trip_status="active",
    )
    db.add(trip)
    db.commit()
    db.refresh(trip)

    assert trip.meeting_point_name == "Vadodara Central Bus Station"
    assert float(trip.meeting_point_lat) == pytest.approx(22.3105, abs=1e-4)
    assert float(trip.meeting_point_lng) == pytest.approx(73.1812, abs=1e-4)
    assert trip.rsvp_deadline == deadline
    assert trip.trip_status == "active"

    # End trip
    trip.trip_status = TripStatus.ended.value
    db.commit()
    db.refresh(trip)
    assert trip.trip_status == "ended"


def test_meeting_point_update_schema_validation():
    """MeetingPointUpdate validates valid coordinates and rejects invalid ranges."""
    valid = MeetingPointUpdate(
        meeting_point_name="Goa Airport Terminal 1",
        meeting_point_lat=15.3808,
        meeting_point_lng=73.8314,
    )
    assert valid.meeting_point_name == "Goa Airport Terminal 1"

    # Blank name rejected
    with pytest.raises(ValidationError):
        MeetingPointUpdate(
            meeting_point_name="   ",
            meeting_point_lat=15.3808,
            meeting_point_lng=73.8314,
        )

    # Latitude out of bounds
    with pytest.raises(ValidationError):
        MeetingPointUpdate(
            meeting_point_name="Valid Name",
            meeting_point_lat=95.0,
            meeting_point_lng=73.8314,
        )

    # Longitude out of bounds
    with pytest.raises(ValidationError):
        MeetingPointUpdate(
            meeting_point_name="Valid Name",
            meeting_point_lat=15.3808,
            meeting_point_lng=-195.0,
        )


def test_trip_response_schema_serialization(test_user):
    """TripResponse serializes all Sprint 3 fields properly."""
    deadline = datetime(2026, 11, 30, 18, 0, tzinfo=timezone.utc)
    trip = Trip(
        id=99,
        title="Schema Serialization Trip",
        description="Testing schema",
        destination="Goa",
        start_date=datetime(2026, 12, 1).date(),
        end_date=datetime(2026, 12, 5).date(),
        host_id=test_user.id,
        trip_code="SP3TEST3",
        meeting_point_name="Surat Station",
        meeting_point_lat=21.2035,
        meeting_point_lng=72.8402,
        rsvp_deadline=deadline,
        trip_status="active",
        created_at=datetime.now(timezone.utc),
    )

    response = TripResponse.model_validate(trip)
    assert response.meeting_point_name == "Surat Station"
    assert response.meeting_point_lat == pytest.approx(21.2035, abs=1e-4)
    assert response.meeting_point_lng == pytest.approx(72.8402, abs=1e-4)
    assert response.rsvp_deadline == deadline
    assert response.trip_status == "active"


def test_sprint3_migration_and_seed_preservation():
    """End-to-end test of Alembic migration upgrade/downgrade and GOASP2DM member preservation."""
    assert run_verification() is True

def test_host_ended_trip_with_future_end_date_reports_ended():
    from datetime import date, datetime, timedelta, timezone
    from app.schemas.trip import TripResponse

    today = date.today()
    trip = TripResponse(
        id=1,
        title="Goa Trip",
        description=None,
        destination="Goa",
        start_date=today,
        end_date=today + timedelta(days=1),
        host_id=1,
        trip_code="GOASP2DM",
        created_at=datetime.now(timezone.utc),
        trip_status="ended",
    )

    response = trip.model_dump()
    assert response["trip_status"] == "ended"
    assert response["status"] == "ended"


def test_trip_and_sos_timestamps_round_trip_as_utc(db, test_user):
    utc_time = datetime(2026, 12, 1, 12, tzinfo=timezone.utc)
    local_time = utc_time.astimezone(timezone(timedelta(hours=5, minutes=30)))
    legacy_time = utc_time.replace(tzinfo=None)
    trip = Trip(
        title="Timestamp test",
        destination="Goa",
        start_date=utc_time.date(),
        end_date=utc_time.date(),
        host_id=test_user.id,
        trip_code="TIMESTMP",
        created_at=legacy_time,
        updated_at=local_time,
    )
    db.add(trip)
    db.flush()
    member = TripMember(trip_id=trip.id, user_id=test_user.id, joined_at=local_time)
    alert = SOSAlert(
        trip_id=trip.id,
        user_id=test_user.id,
        created_at=local_time,
        updated_at=legacy_time,
        resolved_at=local_time,
    )
    db.add_all([member, alert])
    db.commit()

    for instance in (trip, member, alert):
        db.refresh(instance)
    for timestamp in (
        trip.created_at, trip.updated_at, member.joined_at,
        alert.created_at, alert.updated_at, alert.resolved_at,
    ):
        assert timestamp == utc_time
        assert timestamp.tzinfo is timezone.utc
