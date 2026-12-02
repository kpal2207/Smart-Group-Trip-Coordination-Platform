"""Authorization dependencies for trip booking and transport records."""

from datetime import datetime, timezone

from fastapi import Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import (
    TRIP_MEMBERSHIP_NOT_FOUND,
    require_trip,
    require_trip_host,
    require_trip_member,
)
from app.models.trip import Trip
from app.models.user import User
from app.trip_lifecycle import trip_end_reason


def require_trip_booking_editor(
    trip_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
) -> Trip:
    """Require an active trip host for modifying bookings or transport records."""
    # Lock the trip row so concurrent record edits, closure, and host transfers serialize.
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(
        db,
        trip_id,
        user.id,
        missing_status=404,
        missing_detail=TRIP_MEMBERSHIP_NOT_FOUND,
    )
    require_trip_host(trip, user.id, detail="Only the trip host can edit the plan.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. The plan is read-only.")
    return trip
