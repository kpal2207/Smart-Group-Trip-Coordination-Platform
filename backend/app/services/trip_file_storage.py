"""Private Supabase Storage for trip files.

Only the backend talks to Storage, using the server-only service-role (secret)
key; browsers never receive that key. The bucket is private, so objects are
reachable only through this backend: proxied downloads or short-lived signed
URLs issued after the backend has checked trip membership.

Object names never contain user input: `trips/<trip id>/<random hex>`.
"""

from __future__ import annotations

import logging
import uuid
from urllib.parse import quote

import httpx

from app.config import settings

logger = logging.getLogger(__name__)

SIGNED_URL_SECONDS = 60
_TIMEOUT = httpx.Timeout(20.0, connect=5.0)


class TripFileStorageError(RuntimeError):
    """Storage was unreachable or refused the request. Never carries secrets."""


def new_object_path(trip_id: int) -> str:
    return f"trips/{int(trip_id)}/{uuid.uuid4().hex}"


class SupabaseTripFileStorage:
    def __init__(self, base_url: str, service_key: str, bucket: str, *, client: httpx.Client | None = None):
        self._root = f"{base_url.rstrip('/')}/storage/v1"
        self._key = service_key
        self._bucket = bucket
        self._client = client

    def _headers(self, extra: dict[str, str] | None = None) -> dict[str, str]:
        headers = {"apikey": self._key}
        # Legacy service_role keys are JWTs and also go in Authorization. New
        # `sb_secret_...` keys are accepted by the API gateway via `apikey` only.
        if self._key.count(".") == 2:
            headers["Authorization"] = f"Bearer {self._key}"
        headers.update(extra or {})
        return headers

    def _request(self, operation: str, method: str, url: str, **kwargs) -> httpx.Response:
        try:
            if self._client is not None:
                response = self._client.request(method, url, timeout=_TIMEOUT, **kwargs)
            else:
                with httpx.Client(timeout=_TIMEOUT) as client:
                    response = client.request(method, url, **kwargs)
        except httpx.HTTPError as exc:
            raise TripFileStorageError(f"Storage {operation} failed: {type(exc).__name__}") from None
        if response.status_code >= 400:
            raise TripFileStorageError(f"Storage {operation} failed with HTTP {response.status_code}")
        return response

    def _object_url(self, path: str) -> str:
        return f"{self._root}/object/{self._bucket}/{path}"

    def upload(self, path: str, contents: bytes, content_type: str) -> None:
        self._request("upload", "POST", self._object_url(path), content=contents, headers=self._headers({
            "Content-Type": content_type, "x-upsert": "false", "cache-control": "max-age=0",
        }))

    def download(self, path: str) -> bytes:
        return self._request("download", "GET", self._object_url(path), headers=self._headers()).content

    def signed_download_url(self, path: str, filename: str, expires_in: int = SIGNED_URL_SECONDS) -> str:
        response = self._request(
            "signing", "POST", f"{self._root}/object/sign/{self._bucket}/{path}",
            json={"expiresIn": expires_in}, headers=self._headers(),
        )
        try:
            signed = response.json()["signedURL"]
        except (ValueError, KeyError, TypeError):
            raise TripFileStorageError("Storage signing returned an unexpected response") from None
        if not isinstance(signed, str) or not signed.startswith("/"):
            raise TripFileStorageError("Storage signing returned an unexpected response")
        separator = "&" if "?" in signed else "?"
        return f"{self._root}{signed}{separator}download={quote(filename, safe='')}"

    def delete(self, path: str) -> None:
        self._request("delete", "DELETE", f"{self._root}/object/{self._bucket}",
                      json={"prefixes": [path]}, headers=self._headers())


def get_trip_file_storage() -> SupabaseTripFileStorage | None:
    """FastAPI dependency: the configured Storage backend, or None for database storage."""
    if settings.TRIP_FILE_STORAGE != "supabase":
        return None
    return SupabaseTripFileStorage(
        settings.SUPABASE_URL,
        settings.SUPABASE_SERVICE_ROLE_KEY.get_secret_value(),
        settings.SUPABASE_STORAGE_BUCKET,
    )


def process_storage_deletions(db, storage: SupabaseTripFileStorage, *, paths=None, limit: int = 100) -> int:
    """Delete queued Storage objects; returns how many were removed.

    Rows are removed from the queue only after Storage confirms the delete, so
    a failure is retried by the next run (the cleanup script or a later delete).
    """
    from sqlalchemy import select

    from app.models.storage_deletion import StorageDeletion

    query = select(StorageDeletion).order_by(StorageDeletion.id).limit(limit)
    if paths is not None:
        query = query.where(StorageDeletion.object_path.in_(list(paths)))
    removed = 0
    for entry in db.scalars(query).all():
        try:
            storage.delete(entry.object_path)
        except TripFileStorageError as exc:
            entry.attempts = (entry.attempts or 0) + 1
            entry.last_error = str(exc)[:200]
            logger.warning("Stored trip file object %s not removed yet: %s", entry.object_path, exc)
        else:
            db.delete(entry)
            removed += 1
    db.commit()
    return removed


def enqueue_storage_deletion(db, path: str) -> None:
    """Record an object to remove later (for uploads whose database row never committed)."""
    from sqlalchemy.exc import IntegrityError

    from app.models.storage_deletion import StorageDeletion

    try:
        db.add(StorageDeletion(object_path=path))
        db.commit()
    except IntegrityError:
        db.rollback()
