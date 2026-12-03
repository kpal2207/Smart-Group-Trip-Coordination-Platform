from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.models.itinerary import ItineraryStop
from app.models.travel_workspace import TravelRecord
from app.models.trip import TripMember
from app.models.user import User
from app.schemas.travel_workspace import Allowance, AtlasStop, Journey, TravelData, TravelRecordResponse

router = APIRouter(prefix="/travel", tags=["Travel workspace"])


@router.get("/atlas", response_model=list[AtlasStop])
def atlas_stops(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return (
        db.query(ItineraryStop)
        .join(TripMember, TripMember.trip_id == ItineraryStop.trip_id)
        .filter(TripMember.user_id == user.id, ItineraryStop.latitude.is_not(None), ItineraryStop.longitude.is_not(None))
        .order_by(ItineraryStop.stop_date, ItineraryStop.position, ItineraryStop.id)
        .all()
    )


@router.get("/records", response_model=list[TravelRecordResponse])
def list_records(db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return db.query(TravelRecord).filter_by(user_id=user.id).order_by(TravelRecord.id.desc()).all()


def owned_record(db: Session, user_id: int, record_id: int):
    record = db.query(TravelRecord).filter_by(user_id=user_id, id=record_id).with_for_update().first()
    if record is None:
        raise HTTPException(404, "Travel record not found.")
    return record


def save_record(db: Session, record: TravelRecord, data: TravelData):
    if isinstance(data, Journey) and data.trip_ids:
        requested = set(data.trip_ids)
        memberships = db.query(TripMember.trip_id).filter(
            TripMember.user_id == record.user_id, TripMember.trip_id.in_(requested)
        ).all()
        if {trip_id for (trip_id,) in memberships} != requested:
            raise HTTPException(404, "One or more linked trips are unavailable.")
    record.kind = data.kind
    record.year_key = data.year if isinstance(data, Allowance) else None
    record.data = data.model_dump(mode="json")
    db.add(record)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        if isinstance(data, Allowance):
            raise HTTPException(409, "This year already has an allowance.") from exc
        raise
    db.refresh(record)
    return record


@router.post("/records", response_model=TravelRecordResponse, status_code=201)
def create_record(data: TravelData, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    return save_record(db, TravelRecord(user_id=user.id), data)


@router.put("/records/{record_id}", response_model=TravelRecordResponse)
def update_record(record_id: int, data: TravelData, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    record = owned_record(db, user.id, record_id)
    if record.kind != data.kind:
        raise HTTPException(422, "A travel record cannot change its type.")
    return save_record(db, record, data)


@router.delete("/records/{record_id}", status_code=204)
def delete_record(record_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    db.delete(owned_record(db, user.id, record_id))
    db.commit()
