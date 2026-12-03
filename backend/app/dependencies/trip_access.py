"""Shared trip access checks for routers and services."""

from datetime import datetime, timezone

from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.trip_lifecycle import trip_end_reason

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
    for_update: bool = False,
    missing_status: int = status.HTTP_403_FORBIDDEN,
    missing_detail: str = "You must be an active member of this trip.",
) -> TripMember:
    query = db.query(TripMember).filter(TripMember.trip_id == trip_id, TripMember.user_id == user_id)
    if for_update:
        query = query.with_for_update()
    membership = query.first()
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


def require_trip_plan_editor(
    trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
) -> Trip:
    # Lock the trip so concurrent planning writes, closure, and host transfers serialize.
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_status=404, missing_detail=TRIP_MEMBERSHIP_NOT_FOUND)
    require_trip_host(trip, user.id, detail="Only the trip host can edit the plan.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. The plan is read-only.")
    return trip


def require_open_trip_member(
    trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
) -> Trip:
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_status=404, missing_detail=TRIP_MEMBERSHIP_NOT_FOUND)
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended and is read-only.")
    return trip
