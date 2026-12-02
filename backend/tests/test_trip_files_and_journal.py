"""Exercise standalone trip files and post-trip journal endpoints."""

from datetime import datetime, timedelta, timezone

import pytest

from app.routers import trip_files



# Uploads are checked against their file signature, so photos need a real PNG header.
PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"pngbytes"
WEBP_BYTES = b"RIFF\x0c\x00\x00\x00WEBPVP8 " + b"webp"

def _create_trip(client, headers, start, end):
    response = client.post(
        "/trips/",
        headers=headers,
        json={
            "title": "Mountain Drive",
            "destination": "Manali",
            "start_date": start.isoformat(),
            "end_date": end.isoformat(),
        },
    )
    assert response.status_code == 201, response.text
    return response.json()


@pytest.fixture
def active_trip(client, auth_header):
    today = datetime.now(timezone.utc).date()
    start = today + timedelta(days=5)
    end = today + timedelta(days=8)
    trip = _create_trip(client, auth_header, start, end)
    return trip, start, end


def _create_third_user_header(client, db):
    from app.models.user import User
    from tests.conftest import bearer_header_for

    # Sign-in is Supabase-only; tests use server-signed tokens like conftest.
    user = User(name="Third User", email="third@example.com", password_hash="supabase_managed")
    db.add(user)
    db.commit()
    return bearer_header_for(user)


def test_trip_files_membership_download_and_delete_authorization(client, db, auth_header, auth_header_second, active_trip):
    trip, start, end = active_trip
    files_url = f"/trips/{trip['id']}/files"

    # Non-member cannot list or upload.
    assert client.get(files_url, headers=auth_header_second).status_code == 404
    assert client.post(files_url, headers=auth_header_second, params={"filename": "notes.txt"}, content=b"hi").status_code == 404

    # Host uploads a document; non-member still cannot download or delete it.
    host_upload = client.post(files_url, headers=auth_header, params={"filename": "plan.pdf"}, content=b"%PDF-1.4")
    assert host_upload.status_code == 201, host_upload.text
    host_file = host_upload.json()
    assert "booking_id" not in host_file
    assert client.get(f"{files_url}/{host_file['id']}/download", headers=auth_header_second).status_code == 404
    assert client.delete(f"{files_url}/{host_file['id']}", headers=auth_header_second).status_code == 404

    # Second user joins trip and can list and download permitted files.
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert [f["id"] for f in client.get(files_url, headers=auth_header_second).json()] == [host_file["id"]]

    download = client.get(f"{files_url}/{host_file['id']}/download", headers=auth_header_second)
    assert download.status_code == 200
    assert download.content == b"%PDF-1.4"
    assert download.headers["cache-control"] == "private, no-store"
    assert download.headers["x-content-type-options"] == "nosniff"
    assert "plan.pdf" in download.headers["content-disposition"]

    # Member cannot delete host's file, but can upload and delete their own file.
    assert client.delete(f"{files_url}/{host_file['id']}", headers=auth_header_second).status_code == 403
    member_upload = client.post(files_url, headers=auth_header_second, params={"filename": "packing.txt"}, content=b"tent")
    assert member_upload.status_code == 201, member_upload.text
    member_file = member_upload.json()

    # Third member (also joined) cannot delete second user's file.
    auth_header_third = _create_third_user_header(client, db)
    assert client.post("/trips/join", headers=auth_header_third, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.delete(f"{files_url}/{member_file['id']}", headers=auth_header_third).status_code == 403

    # Uploader can delete their own file.
    assert client.delete(f"{files_url}/{member_file['id']}", headers=auth_header_second).status_code == 204

    # Host can delete another member's file.
    member_upload_2 = client.post(files_url, headers=auth_header_second, params={"filename": "map.webp"}, content=WEBP_BYTES)
    assert member_upload_2.status_code == 201
    assert client.delete(f"{files_url}/{member_upload_2.json()['id']}", headers=auth_header).status_code == 204

    # Cross-trip isolation: file cannot be downloaded or deleted via another trip.
    other_trip = _create_trip(client, auth_header, start, end)
    assert client.get(f"/trips/{other_trip['id']}/files/{host_file['id']}/download", headers=auth_header).status_code == 404
    assert client.delete(f"/trips/{other_trip['id']}/files/{host_file['id']}", headers=auth_header).status_code == 404

    # Ended trip makes regular files read-only.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    assert client.post(files_url, headers=auth_header, params={"filename": "late.txt"}, content=b"late").status_code == 409
    assert client.delete(f"{files_url}/{host_file['id']}", headers=auth_header).status_code == 409


def test_trip_files_validation_and_limits(client, auth_header, active_trip, monkeypatch):
    trip, _, _ = active_trip
    # This test is about per-trip file counts; the per-user upload rate limit
    # is covered separately in test_realtime_publishing.py.
    monkeypatch.setattr(trip_files, "enforce_rate_limit", lambda scope, user_id: None)
    files_url = f"/trips/{trip['id']}/files"

    assert client.post(files_url, headers=auth_header, params={"filename": "bad.exe"}, content=b"x").status_code == 422
    assert client.post(files_url, headers=auth_header, params={"filename": "../bad.txt"}, content=b"x").status_code == 422
    assert client.post(files_url, headers=auth_header, params={"filename": "empty.txt"}, content=b"").status_code == 422
    assert client.post(
        files_url, headers=auth_header, params={"filename": "huge.pdf"}, content=b"a" * (5 * 1024 * 1024 + 1),
    ).status_code == 413

    for idx in range(25):
        res = client.post(files_url, headers=auth_header, params={"filename": f"doc_{idx}.txt"}, content=b"ok")
        assert res.status_code == 201, res.text
    assert client.post(files_url, headers=auth_header, params={"filename": "doc_26.txt"}, content=b"ok").status_code == 409

    # A full library must still leave room for the host's post-trip photos.
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    monkeypatch.setattr(trip_files, "MAX_JOURNAL_PHOTOS_PER_TRIP", 1)
    first_photo = client.post(
        files_url, headers=auth_header,
        params={"filename": "recap.png", "journal_photo": True}, content=PNG_BYTES,
    )
    assert first_photo.status_code == 201, first_photo.text
    assert first_photo.json()["is_journal_photo"] is True

    second_photo = client.post(
        files_url, headers=auth_header,
        params={"filename": "another.png", "journal_photo": True}, content=PNG_BYTES,
    )
    assert second_photo.status_code == 409
    assert "journal photos" in second_photo.json()["detail"]


def test_post_trip_journal_supports_host_photos_and_member_reads(client, auth_header, auth_header_second, active_trip):
    trip, start, end = active_trip
    prefix = f"/trips/{trip['id']}"
    journal_url = f"{prefix}/journal"
    photo_params = {"filename": "trip.png", "journal_photo": True}
    payload = {"entry_date": start.isoformat(), "title": "Weekend recap", "notes": "Everyone arrived together."}

    # Non-member cannot read journal.
    assert client.get(journal_url, headers=auth_header_second).status_code == 404

    # Cannot edit journal or upload journal photo before trip ends.
    assert client.post(journal_url, headers=auth_header, json=payload).status_code == 409
    assert client.post(f"{prefix}/files", headers=auth_header, params=photo_params, content=PNG_BYTES).status_code == 409

    # Upload a non-photo document while trip is active to verify non-photo rejection later.
    doc = client.post(f"{prefix}/files", headers=auth_header, params={"filename": "receipt.txt"}, content=b"receipt")
    assert doc.status_code == 201

    # Join second user and end trip.
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    assert client.post(f"{prefix}/end", headers=auth_header).status_code == 200

    # Non-host member cannot upload journal photo or create journal entries.
    assert client.post(f"{prefix}/files", headers=auth_header_second, params=photo_params, content=PNG_BYTES).status_code == 403
    assert client.post(journal_url, headers=auth_header_second, json=payload).status_code == 403

    # Host cannot upload non-photo with journal_photo=True.
    assert client.post(
        f"{prefix}/files", headers=auth_header, params={"filename": "notes.txt", "journal_photo": True}, content=b"txt",
    ).status_code == 422

    # Host uploads a journal photo and creates a journal entry with it.
    photo = client.post(f"{prefix}/files", headers=auth_header, params=photo_params, content=PNG_BYTES)
    assert photo.status_code == 201, photo.text
    photo_id = photo.json()["id"]

    # Reject invalid date, missing photo_id, or non-photo file id.
    assert client.post(journal_url, headers=auth_header, json={
        **payload, "entry_date": (end + timedelta(days=1)).isoformat(),
    }).status_code == 422
    assert client.post(journal_url, headers=auth_header, json={**payload, "photo_ids": [9999]}).status_code == 422
    assert client.post(journal_url, headers=auth_header, json={**payload, "photo_ids": [doc.json()["id"]]}).status_code == 422

    created = client.post(journal_url, headers=auth_header, json={**payload, "photo_ids": [photo_id]})
    assert created.status_code == 201, created.text
    entry = created.json()
    assert entry["photo_ids"] == [photo_id]

    # Member can read the journal entry and download the attached photo.
    assert client.get(journal_url, headers=auth_header_second).json() == [entry]
    photo_dl = client.get(f"{prefix}/files/{photo_id}/download", headers=auth_header_second)
    assert photo_dl.status_code == 200
    assert photo_dl.content == PNG_BYTES

    # Non-host member cannot update/delete; host can update/delete.
    entry_url = f"{journal_url}/{entry['id']}"
    assert client.put(entry_url, headers=auth_header_second, json=payload).status_code == 403
    assert client.delete(entry_url, headers=auth_header_second).status_code == 403
    updated = client.put(entry_url, headers=auth_header, json={**payload, "notes": "Updated recap", "photo_ids": [photo_id]})
    assert updated.status_code == 200
    assert updated.json()["notes"] == "Updated recap"

    # Cross-trip photo cannot be attached to another trip's journal.
    other = _create_trip(client, auth_header, start, end)
    assert client.post(f"/trips/{other['id']}/end", headers=auth_header).status_code == 200
    assert client.post(f"/trips/{other['id']}/journal", headers=auth_header, json={
        **payload, "photo_ids": [photo_id],
    }).status_code == 422

    assert client.delete(entry_url, headers=auth_header).status_code == 204
    assert client.get(journal_url, headers=auth_header).json() == []
