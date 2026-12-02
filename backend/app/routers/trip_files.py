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
from app.routers.journal import require_journal_editor
from app.schemas.trip_file import TripFileLinkResponse, TripFileResponse
from app.services.file_types import EXTENSION_TYPES, PHOTO_TYPES, verified_content_type
from app.services.rate_limits import enforce_rate_limit
from app.services.trip_file_storage import (
    SIGNED_URL_SECONDS, SupabaseTripFileStorage, TripFileStorageError, enqueue_storage_deletion,
    get_trip_file_storage, new_object_path, process_storage_deletions,
)
from app.trip_lifecycle import trip_end_reason


router = APIRouter(prefix="/trips/{trip_id}/files", tags=["Trip files"])
MAX_FILE_BYTES = 5 * 1024 * 1024
MAX_FILES_PER_TRIP = 25
ALLOWED_EXTENSIONS = frozenset(EXTENSION_TYPES)
STORAGE_UNAVAILABLE = "File storage is temporarily unavailable. Please try again."
NO_STORE_HEADERS = {"Cache-Control": "private, no-store"}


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


def _require_storage(storage: SupabaseTripFileStorage | None) -> SupabaseTripFileStorage:
    if storage is None:
        # A Storage-backed row exists but this server has no Storage credentials.
        raise HTTPException(status_code=503, detail=STORAGE_UNAVAILABLE)
    return storage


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
    storage: SupabaseTripFileStorage | None = Depends(get_trip_file_storage),
):
    await run_in_threadpool(require_visible_trip_membership, db, trip_id, user.id)
    enforce_rate_limit("upload", user.id)
    name = filename.strip()
    if re.search(r"[/\\\x00-\x1f\x7f]", name) or PurePath(name).suffix.lower() not in ALLOWED_EXTENSIONS:
        raise HTTPException(status_code=422, detail="Choose a PDF, text file, JPEG, PNG, or WebP with a valid filename.")
    if journal_photo and (booking_id is not None or EXTENSION_TYPES[PurePath(name).suffix.lower()] not in PHOTO_TYPES):
        raise HTTPException(status_code=422, detail="Choose a JPEG, PNG, or WebP photo for the journal.")

    contents = bytearray()
    async for chunk in request.stream():
        if len(contents) + len(chunk) > MAX_FILE_BYTES:
            raise HTTPException(status_code=413, detail="Trip files are limited to 5 MiB each.")
        contents.extend(chunk)
    if not contents:
        raise HTTPException(status_code=422, detail="The selected file is empty.")
    content_type = verified_content_type(name, bytes(contents))
    if content_type is None:
        raise HTTPException(status_code=422, detail="The file's contents do not match its type.")
    return await run_in_threadpool(
        _save_file, db, trip_id, user, name, booking_id, bytes(contents), content_type, journal_photo, storage,
    )


def _save_file(
    db: Session, trip_id: int, user: User, name: str, booking_id: int | None, contents: bytes,
    content_type: str, journal_photo: bool, storage: SupabaseTripFileStorage | None,
):
    # Authorization and limits run under the trip row lock before any bytes are stored.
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

    storage_path = None
    if storage is not None:
        storage_path = new_object_path(trip_id)
        try:
            storage.upload(storage_path, contents, content_type)
        except TripFileStorageError:
            db.rollback()
            raise HTTPException(status_code=503, detail=STORAGE_UNAVAILABLE) from None
    entry = TripFile(
        trip_id=trip_id, booking_id=booking_id, uploaded_by=user.id, filename=name, size_bytes=len(contents),
        content_type=content_type, contents=None if storage_path else contents, storage_path=storage_path,
    )
    try:
        db.add(entry)
        db.flush()
        result = TripFileResponse.model_validate(entry)
        db.commit()
    except Exception:
        db.rollback()
        if storage_path:
            try:
                storage.delete(storage_path)
            except TripFileStorageError:
                enqueue_storage_deletion(db, storage_path)
        raise
    return result


@router.get("/{file_id}/download")
def download_file(
    trip_id: int, file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
    storage: SupabaseTripFileStorage | None = Depends(get_trip_file_storage),
):
    require_visible_trip_membership(db, trip_id, user.id)
    entry = _get_file(db, trip_id, file_id)
    if entry.storage_path:
        try:
            contents = _require_storage(storage).download(entry.storage_path)
        except TripFileStorageError:
            raise HTTPException(status_code=503, detail=STORAGE_UNAVAILABLE) from None
    else:
        contents = entry.contents
    return Response(contents, media_type="application/octet-stream", headers={
        "Content-Disposition": f"attachment; filename*=UTF-8''{quote(entry.filename, safe='')}",
        "X-Content-Type-Options": "nosniff",
        **NO_STORE_HEADERS,
    })


@router.get("/{file_id}/link", response_model=TripFileLinkResponse)
def file_download_link(
    trip_id: int, file_id: int, response: Response, db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
    storage: SupabaseTripFileStorage | None = Depends(get_trip_file_storage),
):
    """Short-lived signed download URL for Storage-backed files (after membership checks)."""
    require_visible_trip_membership(db, trip_id, user.id)
    entry = _get_file(db, trip_id, file_id)
    if not entry.storage_path:
        raise HTTPException(status_code=409, detail="This file is downloaded through the API.")
    try:
        url = _require_storage(storage).signed_download_url(entry.storage_path, entry.filename)
    except TripFileStorageError:
        raise HTTPException(status_code=503, detail=STORAGE_UNAVAILABLE) from None
    response.headers.update(NO_STORE_HEADERS)
    return TripFileLinkResponse(url=url, expires_in=SIGNED_URL_SECONDS)


@router.delete("/{file_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_file(
    trip_id: int, file_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
    storage: SupabaseTripFileStorage | None = Depends(get_trip_file_storage),
):
    trip = _writable_trip(db, trip_id, user)
    entry = _get_file(db, trip_id, file_id)
    if user.id not in (trip.host_id, entry.uploaded_by):
        raise HTTPException(status_code=403, detail="Only the uploader or trip host can remove this file.")
    storage_path = entry.storage_path
    if storage_path:
        _require_storage(storage)
    # Deleting the row queues its object (database trigger) in the same
    # transaction; the object is removed only after the row is gone, so a
    # failure leaves a queued object to retry, never a row without its file.
    db.delete(entry)
    db.commit()
    if storage_path:
        process_storage_deletions(db, storage, paths=[storage_path])
