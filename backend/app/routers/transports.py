"""CRUD routes for trip transport records."""

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_visible_trip_membership
from app.dependencies.trip_records import require_trip_booking_editor
from app.models.transport import TripTransport
from app.models.trip import Trip
from app.models.user import User
from app.schemas.transport import TransportInput, TransportResponse


router = APIRouter(prefix="/trips/{trip_id}/transports", tags=["Transport"])


def _validate_trip_dates(trip: Trip, payload: TransportInput) -> None:
    if any(not trip.start_date <= local.date() <= trip.end_date for local in (payload.departure, payload.arrival)):
        raise HTTPException(status_code=422, detail="Departure and arrival dates must be within the trip dates.")


def _get_transport(db: Session, trip_id: int, transport_id: int) -> TripTransport:
    record = db.scalar(select(TripTransport).where(TripTransport.trip_id == trip_id, TripTransport.id == transport_id))
    if record is None:
        raise HTTPException(status_code=404, detail="Transport record not found.")
    return record


@router.get("", response_model=list[TransportResponse])
def list_transports(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    """List all transport records for a trip visible to the authenticated member."""
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(
        select(TripTransport)
        .where(TripTransport.trip_id == trip_id)
        .order_by(TripTransport.departure, TripTransport.id)
    ).all()


@router.post("", response_model=TransportResponse, status_code=status.HTTP_201_CREATED)
def create_transport(
    payload: TransportInput,
    trip: Trip = Depends(require_trip_booking_editor),
    db: Session = Depends(get_db),
):
    """Create a transport record on an open trip as its host."""
    _validate_trip_dates(trip, payload)
    record = TripTransport(trip_id=trip.id, **payload.model_dump())
    db.add(record)
    db.flush()
    result = TransportResponse.model_validate(record)
    db.commit()
    return result


@router.put("/{transport_id}", response_model=TransportResponse)
def update_transport(
    transport_id: int,
    payload: TransportInput,
    trip: Trip = Depends(require_trip_booking_editor),
    db: Session = Depends(get_db),
):
    """Update an existing transport record on an open trip as its host."""
    record = _get_transport(db, trip.id, transport_id)
    _validate_trip_dates(trip, payload)
    for field, value in payload.model_dump().items():
        setattr(record, field, value)
    result = TransportResponse.model_validate(record)
    db.commit()
    return result


@router.delete("/{transport_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_transport(
    transport_id: int,
    trip: Trip = Depends(require_trip_booking_editor),
    db: Session = Depends(get_db),
):
    """Delete a transport record on an open trip as its host."""
    db.delete(_get_transport(db, trip.id, transport_id))
    db.commit()
