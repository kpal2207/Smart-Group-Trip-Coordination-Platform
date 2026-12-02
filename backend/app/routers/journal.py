from datetime import date, datetime, timezone
from pathlib import PurePath
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StringConstraints
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import require_trip, require_trip_host, require_trip_member, require_visible_trip_membership
from app.models.journal import TripJournalEntry
from app.models.trip import Trip
from app.models.trip_file import TripFile
from app.models.user import User
from app.trip_lifecycle import trip_end_reason


router = APIRouter(prefix="/trips/{trip_id}/journal", tags=["Trip journal"])
PHOTO_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


def require_journal_editor(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)) -> Trip:
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_status=404)
    require_trip_host(trip, user.id, detail="Only the trip host can edit the journal.")
    if not trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="The journal can be edited after the trip ends.")
    return trip


class JournalInput(BaseModel):
    entry_date: date
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    notes: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=5000)]
    photo_ids: list[PositiveInt] = Field(default_factory=list, max_length=8)


class JournalResponse(JournalInput):
    model_config = ConfigDict(from_attributes=True)
    id: int


def _entry(db: Session, trip_id: int, entry_id: int) -> TripJournalEntry:
    result = db.scalar(select(TripJournalEntry).where(TripJournalEntry.trip_id == trip_id, TripJournalEntry.id == entry_id))
    if result is None:
        raise HTTPException(status_code=404, detail="Journal entry not found.")
    return result


def _save(db: Session, trip: Trip, payload: JournalInput, entry: TripJournalEntry) -> JournalResponse:
    if not trip.start_date <= payload.entry_date <= trip.end_date:
        raise HTTPException(status_code=422, detail="Choose an entry date within the trip dates.")
    photo_ids = list(dict.fromkeys(payload.photo_ids))
    files = db.scalars(select(TripFile.filename).where(TripFile.trip_id == trip.id, TripFile.id.in_(photo_ids))).all()
    if len(files) != len(photo_ids) or any(PurePath(name).suffix.lower() not in PHOTO_EXTENSIONS for name in files):
        raise HTTPException(status_code=422, detail="Choose photos from this trip's files.")
    for field, value in payload.model_dump().items():
        setattr(entry, field, value)
    entry.photo_ids = photo_ids
    db.add(entry)
    db.flush()
    result = JournalResponse.model_validate(entry)
    db.commit()
    return result


@router.get("", response_model=list[JournalResponse])
def list_entries(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(select(TripJournalEntry).where(TripJournalEntry.trip_id == trip_id).order_by(
        TripJournalEntry.entry_date, TripJournalEntry.id,
    )).all()


@router.post("", response_model=JournalResponse, status_code=status.HTTP_201_CREATED)
def add_entry(payload: JournalInput, trip: Trip = Depends(require_journal_editor), db: Session = Depends(get_db)):
    return _save(db, trip, payload, TripJournalEntry(trip_id=trip.id))


@router.put("/{entry_id}", response_model=JournalResponse)
def update_entry(entry_id: int, payload: JournalInput, trip: Trip = Depends(require_journal_editor), db: Session = Depends(get_db)):
    return _save(db, trip, payload, _entry(db, trip.id, entry_id))


@router.delete("/{entry_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_entry(entry_id: int, trip: Trip = Depends(require_journal_editor), db: Session = Depends(get_db)):
    db.delete(_entry(db, trip.id, entry_id))
    db.commit()
