from datetime import datetime, timezone
from pathlib import PurePath
import re
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from starlette.concurrency import run_in_threadpool
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import TRIP_MEMBERSHIP_NOT_FOUND, require_trip, require_trip_member, require_visible_trip_membership
from app.models.booking import TripBooking
from app.models.trip import Trip
from app.models.trip_file import TripFile
from app.models.user import User
from app.routers.journal import PHOTO_EXTENSIONS, require_journal_editor
from app.schemas.trip_file import TripFileResponse
from app.trip_lifecycle import trip_end_reason


router = APIRouter(prefix="/trips/{trip_id}/files", tags=["Trip files"])
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_FILES_PER_TRIP = 25
ALLOWED_EXTENSIONS = {".pdf", ".txt", ".jpg", ".jpeg", ".png", ".webp"}


def _writable_trip(db: Session, trip_id: int, user: User) -> Trip:
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_status=404, missing_detail=TRIP_MEMBERSHIP_NOT_FOUND)
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. Its files are read-only.")
    return trip


def _get_file(db: Session, trip_id: int, file_id: int) -> TripFile:
    entry = db.scalar(select(TripFile).where(TripFile.trip_id == trip_id, TripFile.id == file_id))
    if entry is None:
        raise HTTPException(status_code=404, detail="Trip file not found.")
    return entry


@router.get("", response_model=list[TripFileResponse])
def list_files(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(select(TripFile).where(TripFile.trip_id == trip_id).order_by(TripFile.id.desc())).all()


@router.post("", response_model=TripFileResponse, status_code=status.HTTP_201_CREATED)
async def upload_file(
    trip_id: int, request: Request, filename: str = Query(min_length=1, max_length=200),
    booking_id: int | None = Query(default=None, gt=0),
    journal_photo: bool = False,
    db: Session = Depends(get_db), user: User = Depends(get_current_user),
):
    await run_in_threadpool(require_visible_trip_membership, db, trip_id, user.id)
    name = filename.strip()
    if re.search(r"[/\\\x00-\x1f\x7f]", name) or PurePath(name).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=422, detail="Choose a PDF, text file, JPEG, PNG, or WebP with a valid filename.")
    if journal_photo and (booking_id is not None or PurePath(name).suffix.lower() not in PHOTO_EXTENSIONS):
        raise HTTPException(status_code=422, detail="Choose a JPEG, PNG, or WebP photo for the journal.")

    contents = bytearray()
    async for chunk in request.stream():
        if len(contents) + len(chunk) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="Trip files are limited to 5 MiB each.")
        contents.extend(chunk)
    if not contents:
        raise HTTPException(status_code=422, detail="The selected file is empty.")
    return await run_in_threadpool(_save_file, db, trip_id, user, name, booking_id, bytes(contents), journal_photo)


def _save_file(db: Session, trip_id: int, user: User, name: str, booking_id: int | None, contents: bytes, journal_photo: bool):
    if journal_photo:
        require_journal_editor(trip_id, db, user)
    else:
        _writable_trip(db, trip_id, user)
    if booking_id is not None and db.scalar(select(TripBooking.id).where(
        TripBooking.id == booking_id, TripBooking.trip_id == trip_id,
    )) is None:
        raise HTTPException(status_code=404, detail="Booking not found.")
    count = db.scalar(select(func.count(TripFile.id)).where(TripFile.trip_id == trip_id))
    if count >= MAX_FILES_PER_TRIP:
        raise HTTPException(status_code=409, detail="This trip already has 25 files.")
    entry = TripFile(trip_id=trip_id, booking_id=booking_id, uploaded_by=user.id,
                     filename=name, size_bytes=len(contents), contents=contents)
    db.add(entry)
    db.flush()
    result = TripFileResponse.model_validate(entry)
    db.commit()
    return result


@router.get("/{file_id}/download")
def download_file(trip_id: int, file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    entry = _get_file(db, trip_id, file_id)
    return Response(entry.contents, media_type="application/octet-stream", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(entry.filename, safe='')}",
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
    })


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(trip_id: int, file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    trip = _writable_trip(db, trip_id, user)
    entry = _get_file(db, trip_id, file_id)
    if user.id not in (trip.host_id, entry.uploaded_by):
        raise HTTPException(status_code=403, detail="Only the uploader or trip host can remove this file.")
    db.delete(entry)
    db.commit()
