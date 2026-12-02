"""Apply meeting-point changes in the caller's trip transaction."""

from sqlalchemy.orm import Session

from app.models.trip import Trip
from app.services.trip_notifications import notify_other_members


def set_meeting_point(
    db: Session, trip: Trip, *, name: str | None, latitude: float | None, longitude: float | None,
) -> None:
    trip.meeting_point_name = name
    trip.meeting_point_lat = latitude
    trip.meeting_point_lng = longitude
    message = f"Meeting point updated to {name}." if name else "The itinerary meeting point was cleared."
    notify_other_members(db, trip.id, trip.host_id, "meeting_point_updated", message)
