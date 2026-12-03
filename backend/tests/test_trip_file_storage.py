"""Secure trip file storage: content verification, private Storage and signed URLs.

No test contacts real Supabase Storage: the router uses a fake backend through
FastAPI's dependency override, and the HTTP client is exercised against
httpx.MockTransport.
"""

from datetime import datetime, timedelta, timezone
import json

import httpx
import pytest
from sqlalchemy import text

from app.config import Settings
from app.main import app
from app.models.storage_deletion import StorageDeletion
from app.models.trip_file import TripFile
from app.schemas.trip_file import TripFileResponse
from app.services.file_types import sniff_content_type, verified_content_type
from app.services.trip_file_storage import (
    SupabaseTripFileStorage, TripFileStorageError, get_trip_file_storage, new_object_path,
    process_storage_deletions,
)

PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 16
JPEG = b"\xff\xd8\xff\xe0" + b"\x00" * 16
WEBP = b"RIFF\x10\x00\x00\x00WEBPVP8 " + b"\x00" * 8
PDF = b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n1 0 obj\n"
HTML = b"<!doctype html><script>alert(document.cookie)</script>"
SVG = b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>'


# --- Content verification ----------------------------------------------------------

@pytest.mark.parametrize("name, contents, expected", [
    ("a.png", PNG, "image/png"), ("a.PNG", PNG, "image/png"), ("a.jpg", JPEG, "image/jpeg"),
    ("a.jpeg", JPEG, "image/jpeg"), ("a.webp", WEBP, "image/webp"), ("a.pdf", PDF, "application/pdf"),
    ("notes.txt", "Café hours: 9–5\r\n\tBring cash.".encode(), "text/plain"),
    ("bom.txt", b"\xef\xbb\xbfhello", "text/plain"),
])
def test_matching_name_and_bytes_are_accepted(name, contents, expected):
    assert verified_content_type(name, contents) == expected


@pytest.mark.parametrize("name, contents", [
    ("photo.png", HTML),               # HTML disguised as an image
    ("photo.png", SVG),                # scriptable SVG disguised as an image
    ("photo.jpg", PNG),                # wrong image type for the extension
    ("doc.pdf", b"just text"),
    ("notes.txt", PDF),                # binary document named as text
    ("notes.txt", b"bad\x00byte"),     # NUL byte
    ("notes.txt", b"\xff\xfe\x00b"),   # not UTF-8
    ("page.html", HTML),               # extension not allowed at all
    ("photo.svg", SVG),
])
def test_mismatched_or_unsupported_files_are_rejected(name, contents):
    assert verified_content_type(name, contents) is None


def test_plain_text_that_contains_markup_is_still_text():
    # Accepted only as text/plain; downloads are always attachments with nosniff.
    assert sniff_content_type(b"<b>hello</b>") == "text/plain"


# --- Settings ----------------------------------------------------------------------

def test_storage_mode_requires_url_and_server_key(monkeypatch):
    monkeypatch.setenv("TRIP_FILE_STORAGE", "supabase")
    with pytest.raises(Exception, match="SUPABASE_SERVICE_ROLE_KEY"):
        Settings(_env_file=None)
    monkeypatch.setenv("SUPABASE_URL", "https://project.supabase.co")
    monkeypatch.setenv("SUPABASE_SERVICE_ROLE_KEY", "sb_secret_test_value")
    configured = Settings(_env_file=None)
    assert "sb_secret_test_value" not in repr(configured)
    assert "sb_secret_test_value" not in str(configured.model_dump())


@pytest.mark.parametrize("bucket", ["Trip_Files", "../x", "a", "trip files"])
def test_storage_bucket_name_is_validated(monkeypatch, bucket):
    monkeypatch.setenv("SUPABASE_STORAGE_BUCKET", bucket)
    with pytest.raises(Exception):
        Settings(_env_file=None)


# --- Storage HTTP client -------------------------------------------------------------

def _client(handler, key="sb_secret_abc"):
    return SupabaseTripFileStorage("https://project.supabase.co/", key, "trip-files",
                                   client=httpx.Client(transport=httpx.MockTransport(handler)))


def test_object_paths_never_contain_user_input():
    path = new_object_path(12)
    assert path.startswith("trips/12/") and len(path.split("/")[-1]) == 32


def test_upload_targets_the_private_bucket_without_overwriting():
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"Key": "trip-files/trips/1/x"})

    _client(handler).upload("trips/1/abc", PNG, "image/png")
    request = seen[0]
    assert request.method == "POST"
    assert str(request.url) == "https://project.supabase.co/storage/v1/object/trip-files/trips/1/abc"
    assert request.headers["apikey"] == "sb_secret_abc"
    assert "authorization" not in request.headers  # new secret keys go in apikey only
    assert request.headers["content-type"] == "image/png"
    assert request.headers["x-upsert"] == "false"
    assert request.content == PNG


def test_legacy_jwt_service_keys_are_also_sent_as_bearer_tokens():
    seen = []
    _client(lambda request: seen.append(request) or httpx.Response(200), key="aaa.bbb.ccc").download("trips/1/abc")
    assert seen[0].headers["authorization"] == "Bearer aaa.bbb.ccc"


def test_signed_urls_are_short_lived_and_force_download():
    seen = []

    def handler(request):
        seen.append(request)
        return httpx.Response(200, json={"signedURL": "/object/sign/trip-files/trips/1/abc?token=t0k"})

    url = _client(handler).signed_download_url("trips/1/abc", "Hotel booking #1.pdf")
    assert json.loads(seen[0].content) == {"expiresIn": 60}
    assert str(seen[0].url) == "https://project.supabase.co/storage/v1/object/sign/trip-files/trips/1/abc"
    assert url == ("https://project.supabase.co/storage/v1/object/sign/trip-files/trips/1/abc"
                   "?token=t0k&download=Hotel%20booking%20%231.pdf")


def test_delete_removes_exactly_one_object():
    seen = []
    _client(lambda request: seen.append(request) or httpx.Response(200, json=[])).delete("trips/1/abc")
    assert seen[0].method == "DELETE"
    assert str(seen[0].url) == "https://project.supabase.co/storage/v1/object/trip-files"
    assert json.loads(seen[0].content) == {"prefixes": ["trips/1/abc"]}


@pytest.mark.parametrize("handler", [
    lambda request: httpx.Response(403, json={"message": "sb_secret_abc rejected"}),
    lambda request: (_ for _ in ()).throw(httpx.ConnectError("down")),
])
def test_storage_errors_never_expose_the_key_or_response_body(handler):
    with pytest.raises(TripFileStorageError) as exc:
        _client(handler).download("trips/1/abc")
    assert "sb_secret_abc" not in str(exc.value)


@pytest.mark.parametrize("body", [{"signedURL": "https://evil.example/x"}, {"nope": 1}, ["x"]])
def test_unexpected_signing_responses_are_rejected(body):
    with pytest.raises(TripFileStorageError):
        _client(lambda request: httpx.Response(200, json=body)).signed_download_url("trips/1/abc", "a.pdf")


# --- API with a fake private Storage backend ----------------------------------------------

class FakeStorage:
    def __init__(self):
        self.objects, self.fail = {}, set()

    def _check(self, operation):
        if operation in self.fail:
            raise TripFileStorageError(f"Storage {operation} failed with HTTP 503")

    def upload(self, path, contents, content_type):
        self._check("upload")
        self.objects[path] = (contents, content_type)

    def download(self, path):
        self._check("download")
        return self.objects[path][0]

    def signed_download_url(self, path, filename, expires_in=60):
        self._check("signing")
        return f"https://project.supabase.co/storage/v1/object/sign/trip-files/{path}?token=t&download={filename}"

    def delete(self, path):
        self._check("delete")
        self.objects.pop(path, None)


@pytest.fixture
def storage():
    fake = FakeStorage()
    app.dependency_overrides[get_trip_file_storage] = lambda: fake
    yield fake
    app.dependency_overrides.pop(get_trip_file_storage, None)


@pytest.fixture
def trip(client, auth_header, auth_header_second):
    today = datetime.now(timezone.utc).date()
    response = client.post("/trips/", headers=auth_header, json={
        "title": "Files trip", "destination": "Goa",
        "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat(),
    })
    assert response.status_code == 201, response.text
    created = response.json()
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": created["trip_code"]}).status_code == 200
    return created


def _files(trip):
    return f"/trips/{trip['id']}/files"


def _upload(client, trip, headers, name="ticket.pdf", contents=PDF):
    return client.post(_files(trip), headers=headers, params={"filename": name}, content=contents)


def test_disguised_html_upload_is_rejected_before_anything_is_stored(client, auth_header, trip, storage, db):
    response = _upload(client, trip, auth_header, "photo.png", HTML)
    assert response.status_code == 422
    assert storage.objects == {}
    assert db.query(TripFile).count() == 0


def test_uploads_go_to_private_storage_and_keep_metadata_in_postgres(client, auth_header, trip, storage, db):
    response = _upload(client, trip, auth_header)
    assert response.status_code == 201, response.text
    assert set(response.json()) == {"id", "filename", "is_journal_photo", "uploaded_by", "size_bytes", "uploaded_at"}
    row = db.get(TripFile, response.json()["id"])
    assert row.contents is None
    assert row.content_type == "application/pdf"
    assert row.storage_path.startswith(f"trips/{trip['id']}/") and "ticket" not in row.storage_path
    assert storage.objects[row.storage_path] == (PDF, "application/pdf")


def test_members_download_through_the_api_and_get_signed_links(client, auth_header, auth_header_second, trip, storage):
    file_id = _upload(client, trip, auth_header).json()["id"]
    url = f"{_files(trip)}/{file_id}"
    download = client.get(f"{url}/download", headers=auth_header_second)
    assert download.status_code == 200 and download.content == PDF
    assert download.headers["content-type"] == "application/octet-stream"
    assert download.headers["content-disposition"].startswith("attachment;")
    assert download.headers["x-content-type-options"] == "nosniff"
    assert download.headers["cache-control"] == "private, no-store"
    link = client.get(f"{url}/link", headers=auth_header_second)
    assert link.status_code == 200
    assert link.json()["expires_in"] == 60
    assert link.json()["url"].startswith("https://project.supabase.co/storage/v1/object/sign/trip-files/trips/")
    assert link.headers["cache-control"] == "private, no-store"


def test_outsiders_and_anonymous_users_get_no_file_or_link(client, auth_header, trip, storage, db):
    from app.models.user import User
    from tests.conftest import bearer_header_for

    outsider = User(name="Outsider", email="outsider@example.com", password_hash="supabase_managed")
    db.add(outsider)
    db.commit()
    outsider_header = bearer_header_for(outsider)
    file_id = _upload(client, trip, auth_header).json()["id"]
    url = f"{_files(trip)}/{file_id}"
    for suffix in ("/download", "/link"):
        assert client.get(f"{url}{suffix}").status_code == 401
        assert client.get(f"{url}{suffix}", headers=outsider_header).status_code == 404
    assert client.delete(url, headers=outsider_header).status_code == 404
    assert _upload(client, trip, outsider_header).status_code == 404
    assert len(storage.objects) == 1


def test_file_ids_cannot_be_used_across_trips(client, auth_header, trip, storage):
    file_id = _upload(client, trip, auth_header).json()["id"]
    today = datetime.now(timezone.utc).date()
    other = client.post("/trips/", headers=auth_header, json={
        "title": "Other", "destination": "Pune",
        "start_date": today.isoformat(), "end_date": today.isoformat(),
    }).json()
    for suffix in ("/download", "/link"):
        assert client.get(f"/trips/{other['id']}/files/{file_id}{suffix}", headers=auth_header).status_code == 404
    assert client.delete(f"/trips/{other['id']}/files/{file_id}", headers=auth_header).status_code == 404
    assert len(storage.objects) == 1


def test_only_the_uploader_or_host_can_delete_and_the_object_follows(client, auth_header, auth_header_second, trip, storage):
    host_file = _upload(client, trip, auth_header).json()["id"]
    member_file = _upload(client, trip, auth_header_second, "notes.txt", b"Gate code 42").json()["id"]
    assert client.delete(f"{_files(trip)}/{host_file}", headers=auth_header_second).status_code == 403
    assert len(storage.objects) == 2
    assert client.delete(f"{_files(trip)}/{member_file}", headers=auth_header_second).status_code == 204
    assert client.delete(f"{_files(trip)}/{host_file}", headers=auth_header).status_code == 204
    assert storage.objects == {}


def test_storage_outage_fails_cleanly_without_partial_rows(client, auth_header, trip, storage, db):
    storage.fail.add("upload")
    assert _upload(client, trip, auth_header).status_code == 503
    assert db.query(TripFile).count() == 0
    storage.fail.clear()
    file_id = _upload(client, trip, auth_header).json()["id"]
    storage.fail.update({"download", "signing"})
    assert client.get(f"{_files(trip)}/{file_id}/download", headers=auth_header).status_code == 503
    assert client.get(f"{_files(trip)}/{file_id}/link", headers=auth_header).status_code == 503


def test_stored_object_is_removed_if_the_database_insert_fails(client, auth_header, trip, storage, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("simulated database failure")

    monkeypatch.setattr(TripFileResponse, "model_validate", broken)
    assert _upload(client, trip, auth_header).status_code == 500
    assert storage.objects == {}


def test_failed_object_cleanup_after_delete_does_not_break_the_request(client, auth_header, trip, storage, db):
    file_id = _upload(client, trip, auth_header).json()["id"]
    storage.fail.add("delete")
    assert client.delete(f"{_files(trip)}/{file_id}", headers=auth_header).status_code == 204
    assert db.get(TripFile, file_id) is None
    # The object is queued for a retry instead of being forgotten.
    [queued] = db.query(StorageDeletion).all()
    assert queued.attempts == 1 and queued.object_path in storage.objects
    storage.fail.clear()
    assert process_storage_deletions(db, storage) == 1
    assert storage.objects == {} and db.query(StorageDeletion).count() == 0


def test_successful_deletes_leave_nothing_queued(client, auth_header, trip, storage, db):
    file_id = _upload(client, trip, auth_header).json()["id"]
    assert client.delete(f"{_files(trip)}/{file_id}", headers=auth_header).status_code == 204
    assert storage.objects == {} and db.query(StorageDeletion).count() == 0


def test_deleting_a_trip_queues_every_stored_object(client, auth_header, trip, storage, db):
    for index in range(3):
        assert _upload(client, trip, auth_header, f"t{index}.pdf").status_code == 201
    legacy = TripFile(trip_id=trip["id"], filename="old.txt", size_bytes=3, contents=b"old")
    db.add(legacy)
    db.commit()
    # Trips are not deletable through the API; this mimics a dashboard delete
    # whose ON DELETE CASCADE removes the file rows inside the database.
    db.execute(text("PRAGMA foreign_keys = ON"))
    db.execute(text("DELETE FROM trips WHERE id = :id"), {"id": trip["id"]})
    db.commit()
    assert db.query(TripFile).count() == 0
    assert sorted(entry.object_path for entry in db.query(StorageDeletion)) == sorted(storage.objects)
    assert process_storage_deletions(db, storage) == 3
    assert storage.objects == {}


def test_upload_rollback_queues_the_object_when_storage_cleanup_also_fails(client, auth_header, trip, storage, db, monkeypatch):
    def broken(*args, **kwargs):
        raise RuntimeError("simulated database failure")

    monkeypatch.setattr(TripFileResponse, "model_validate", broken)
    storage.fail.add("delete")
    assert _upload(client, trip, auth_header).status_code == 500
    [queued] = db.query(StorageDeletion).all()
    assert queued.object_path in storage.objects
    assert db.query(TripFile).count() == 0


def test_cleanup_script_drains_the_queue(client, auth_header, trip, storage, db, monkeypatch):
    from scripts import cleanup_ended_trip_data as script

    file_id = _upload(client, trip, auth_header).json()["id"]
    storage.fail.add("delete")
    client.delete(f"{_files(trip)}/{file_id}", headers=auth_header)
    storage.fail.clear()
    monkeypatch.setattr("app.services.trip_file_storage.get_trip_file_storage", lambda: storage)
    monkeypatch.setattr("app.database.SessionLocal", lambda: _SessionContext(db))
    assert script.main(["--dry-run"]) == 0
    assert len(storage.objects) == 1
    assert script.main([]) == 0
    assert storage.objects == {}


class _SessionContext:
    def __init__(self, session):
        self.session = session

    def __enter__(self):
        return self.session

    def __exit__(self, *exc):
        self.session.rollback()
        return False


def test_limits_and_ended_trips_are_checked_before_bytes_are_stored(client, auth_header, trip, storage, monkeypatch):
    monkeypatch.setattr("app.routers.trip_files.MAX_FILES_PER_TRIP", 1)
    assert _upload(client, trip, auth_header).status_code == 201
    assert _upload(client, trip, auth_header).status_code == 409
    assert len(storage.objects) == 1
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    monkeypatch.setattr("app.routers.trip_files.MAX_FILES_PER_TRIP", 25)
    assert _upload(client, trip, auth_header).status_code == 409
    assert len(storage.objects) == 1
    file_id = next(iter([row for row in client.get(_files(trip), headers=auth_header).json()]))["id"]
    assert client.get(f"{_files(trip)}/{file_id}/download", headers=auth_header).status_code == 200


def test_database_stored_files_keep_working_and_have_no_signed_link(client, auth_header, trip, db):
    file_id = _upload(client, trip, auth_header).json()["id"]
    assert db.get(TripFile, file_id).contents == PDF
    assert client.get(f"{_files(trip)}/{file_id}/download", headers=auth_header).content == PDF
    assert client.get(f"{_files(trip)}/{file_id}/link", headers=auth_header).status_code == 409


def test_storage_backed_file_without_storage_configured_is_unavailable_not_a_crash(client, auth_header, trip, db):
    row = TripFile(trip_id=trip["id"], uploaded_by=None, filename="a.pdf", size_bytes=3,
                   content_type="application/pdf", storage_path=f"trips/{trip['id']}/deadbeef")
    db.add(row)
    db.commit()
    assert client.get(f"{_files(trip)}/{row.id}/download", headers=auth_header).status_code == 503
    assert client.get(f"{_files(trip)}/{row.id}/link", headers=auth_header).status_code == 503
    assert client.delete(f"{_files(trip)}/{row.id}", headers=auth_header).status_code == 503
    assert db.get(TripFile, row.id) is not None


def test_a_row_cannot_hold_both_or_neither_storage_location(db, trip):
    from sqlalchemy.exc import IntegrityError

    for contents, path in ((None, None), (b"x", "trips/1/x")):
        db.add(TripFile(trip_id=trip["id"], filename="a.txt", size_bytes=1, contents=contents, storage_path=path))
        with pytest.raises(IntegrityError):
            db.commit()
        db.rollback()


def test_get_trip_file_storage_defaults_to_database_storage():
    assert get_trip_file_storage() is None


def test_text_allows_tab_line_feed_form_feed_and_carriage_return():
    assert sniff_content_type(b"page one\x0cpage two\r\n\tend") == "text/plain"


@pytest.mark.parametrize("contents", [b"delete\x7fchar", b"bell\x07", b"escape\x1b[0m"])
def test_text_with_other_control_characters_is_not_text(contents):
    assert sniff_content_type(contents) is None


def test_shortest_webp_header_is_recognised():
    header = b"RIFF\x04\x00\x00\x00WEBP"
    assert len(header) == 12
    assert sniff_content_type(header) == "image/webp"
    assert sniff_content_type(header[:11]) is None
