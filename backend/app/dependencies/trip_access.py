"""Shared trip access checks for routers and services."""

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from app.models.trip import Trip, TripMember

TRIP_MEMBERSHIP_NOT_FOUND = "Trip not found or you are not a member."


def require_trip(db: Session, trip_id: int, *, for_update: bool = False) -> Trip:
    query = db.query(Trip).filter(Trip.id == trip_id)
    if for_update:
        query = query.with_for_update()
    trip = query.first()
    if trip is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Trip not found.")
    return trip


def require_trip_member(
    db: Session,
    trip_id: int,
    user_id: int,
    *,
    missing_status: int = status.HTTP_403_FORBIDDEN,
    missing_detail: str = "You must be an active member of this trip.",
) -> TripMember:
    membership = (
        db.query(TripMember)
        .filter(TripMember.trip_id == trip_id, TripMember.user_id == user_id)
        .first()
    )
    if membership is None:
        raise HTTPException(status_code=missing_status, detail=missing_detail)
    return membership


def require_trip_and_member(db: Session, trip_id: int, user_id: int) -> tuple[Trip, TripMember]:
    trip = require_trip(db, trip_id)
    return trip, require_trip_member(db, trip_id, user_id)


def require_visible_trip_membership(db: Session, trip_id: int, user_id: int) -> tuple[Trip, TripMember]:
    """Return the trip and membership, using the same 404 for both missing cases."""
    row = (
        db.query(Trip, TripMember)
        .join(TripMember, TripMember.trip_id == Trip.id)
        .filter(Trip.id == trip_id, TripMember.user_id == user_id)
        .first()
    )
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=TRIP_MEMBERSHIP_NOT_FOUND,
        )
    trip, membership = row
    return trip, membership


def require_trip_host(trip: Trip | None, user_id: int, *, detail: str) -> None:
    if trip is None or trip.host_id != user_id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)
