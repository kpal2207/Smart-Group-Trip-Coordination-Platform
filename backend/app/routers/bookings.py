from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip_plan_editor, require_visible_trip_membership
from app.models.booking import TripBooking
from app.models.itinerary import ItineraryStop
from app.models.trip import Trip
from app.models.trip_file import TripFile
from app.models.user import User
from app.schemas.booking import BookingInput, BookingResponse


router = APIRouter(prefix="/trips/{trip_id}/bookings", tags=["Bookings"])


def _validate_booking(db: Session, trip: Trip, booking: BookingInput) -> None:
    if not trip.start_date <= booking.start_date <= (booking.end_date or booking.start_date) <= trip.end_date:
        raise HTTPException(status_code=422, detail="Booking dates must be within the trip dates.")
    if booking.stop_id is not None:
        stop = db.scalar(select(ItineraryStop).where(ItineraryStop.trip_id == trip.id, ItineraryStop.id == booking.stop_id))
        if stop is None:
            raise HTTPException(status_code=404, detail="The linked itinerary stop was not found.")
        if stop.stop_date != booking.start_date:
            raise HTTPException(status_code=422, detail="The linked stop must be on the booking's start date.")


def _get_booking(db: Session, trip_id: int, booking_id: int) -> TripBooking:
    booking = db.scalar(select(TripBooking).where(TripBooking.trip_id == trip_id, TripBooking.id == booking_id))
    if booking is None:
        raise HTTPException(status_code=404, detail="Booking not found.")
    return booking


@router.get("", response_model=list[BookingResponse])
def list_bookings(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(select(TripBooking).where(TripBooking.trip_id == trip_id).order_by(
        TripBooking.start_date, TripBooking.local_time.nulls_last(), TripBooking.id,
    )).all()


@router.post("", response_model=BookingResponse, status_code=status.HTTP_201_CREATED)
def create_booking(
    payload: BookingInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    _validate_booking(db, trip, payload)
    booking = TripBooking(trip_id=trip.id, **payload.model_dump())
    db.add(booking)
    db.flush()
    result = BookingResponse.model_validate(booking)
    db.commit()
    return result


@router.put("/{booking_id}", response_model=BookingResponse)
def update_booking(
    booking_id: int, payload: BookingInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    booking = _get_booking(db, trip.id, booking_id)
    _validate_booking(db, trip, payload)
    for field, value in payload.model_dump().items():
        setattr(booking, field, value)
    result = BookingResponse.model_validate(booking)
    db.commit()
    return result


@router.delete("/{booking_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_booking(booking_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    booking = _get_booking(db, trip.id, booking_id)
    db.execute(update(TripFile).where(TripFile.trip_id == trip.id, TripFile.booking_id == booking_id).values(booking_id=None))
    db.delete(booking)
    db.commit()
