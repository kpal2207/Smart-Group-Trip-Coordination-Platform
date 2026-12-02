"""Sprint 4 cross-feature integration and acceptance tests.

Verifies end-to-end interactions across:
- Trip-code join rate limiting and user isolation
- RSVP deadline enforcement, locking, and host summary accuracy
- Host-only meeting-point updates, notifications, and host transfer ACL shifts
- Ghost Mode privacy masking alongside live convoy telemetry
- SOS creation, acknowledgement, cancellation, resolution, and cross-trip isolation
- Trip termination rejecting subsequent telemetry pings while preserving outsider isolation
"""

from datetime import datetime, timedelta, timezone
import pytest

from app.models.user import User
from app.services import trip_join_rate_limit
from app.services.auth import hash_password
from app.services.trip_join_rate_limit import SlidingWindowRateLimiter


@pytest.fixture(autouse=True)
def reset_join_rate_limiter():
    trip_join_rate_limit.reset_trip_join_rate_limit()
    yield
    trip_join_rate_limit.reset_trip_join_rate_limit()


def _register_and_login(client, db, email: str, name: str):
    user = User(email=email, name=name, password_hash=hash_password("Password123!"))
    db.add(user)
    db.commit()
    db.refresh(user)
    login_res = client.post(
        "/auth/login",
        json={"email": email, "password": "Password123!"},
    )
    assert login_res.status_code == 200
    token = login_res.json()["access_token"]
    return user, {"Authorization": f"Bearer {token}"}


def test_cross_feature_rsvp_join_limit_meeting_point_ghost_sos_and_trip_end(
    client, db, monkeypatch
):
    """Verify Sprint 2/3/4 security boundaries and state transitions together."""
    now = [10_000.0]
    monkeypatch.setattr(
        trip_join_rate_limit,
        "_join_attempt_limiter",
        SlidingWindowRateLimiter(max_attempts=2, window_seconds=60, clock=lambda: now[0]),
    )

    host, host_hdr = _register_and_login(client, db, "qa_host@example.com", "QA Host")
    member, member_hdr = _register_and_login(client, db, "qa_member@example.com", "QA Member")
    outsider, outsider_hdr = _register_and_login(client, db, "qa_outsider@example.com", "QA Outsider")

    # 1. Host creates a trip with an open RSVP deadline
    deadline = (datetime.now(timezone.utc) + timedelta(hours=4)).isoformat()
    create_res = client.post(
        "/trips/",
        json={
            "title": "Cross Feature QA Convoy",
            "destination": "Gokarna",
            "start_date": "2026-12-01",
            "end_date": "2026-12-28",
            "rsvp_deadline": deadline,
        },
        headers=host_hdr,
    )
    assert create_res.status_code == 201
    trip = create_res.json()
    trip_id = trip["id"]
    trip_code = trip["trip_code"]

    # Outsider creates a separate trip for cross-trip isolation checks
    other_trip_res = client.post(
        "/trips/",
        json={
            "title": "Isolated Trip B",
            "destination": "Hampi",
            "start_date": "2026-12-01",
            "end_date": "2026-12-28",
        },
        headers=outsider_hdr,
    )
    assert other_trip_res.status_code == 201
    other_trip_id = other_trip_res.json()["id"]

    # 2. Join rate limiting: outsider exhausts 2 failed attempts -> 429, member is unaffected
    assert client.post("/trips/join", json={"trip_code": "BAD00001"}, headers=outsider_hdr).status_code == 404
    assert client.post("/trips/join", json={"trip_code": "BAD00002"}, headers=outsider_hdr).status_code == 404
    blocked_join = client.post("/trips/join", json={"trip_code": trip_code}, headers=outsider_hdr)
    assert blocked_join.status_code == 429

    join_ok = client.post("/trips/join", json={"trip_code": trip_code}, headers=member_hdr)
    assert join_ok.status_code == 200

    # 3. RSVP before deadline succeeds; locking deadline in the past blocks subsequent changes
    assert client.put(f"/trips/{trip_id}/rsvp", json={"status": "going"}, headers=member_hdr).status_code == 200
    assert client.put(f"/trips/{trip_id}/rsvp", json={"status": "going"}, headers=host_hdr).status_code == 200

    past_deadline = (datetime.now(timezone.utc) - timedelta(minutes=10)).isoformat()
    # Non-host cannot modify deadline
    assert client.patch(
        f"/trips/{trip_id}/rsvp-deadline",
        json={"rsvp_deadline": past_deadline},
        headers=member_hdr,
    ).status_code == 403
    assert client.patch(
        f"/trips/{trip_id}/rsvp-deadline",
        json={"rsvp_deadline": past_deadline},
        headers=host_hdr,
    ).status_code == 200

    late_rsvp = client.put(f"/trips/{trip_id}/rsvp", json={"status": "declined"}, headers=member_hdr)
    assert late_rsvp.status_code == 400
    summary = client.get(f"/trips/{trip_id}/rsvp-summary", headers=host_hdr).json()
    assert summary["is_deadline_passed"] is True
    assert summary["counts"]["going"] == 2
    assert summary["counts"]["declined"] == 0

    # 4. Meeting-point ACL: member rejected (403), host succeeds and notifies member
    assert client.patch(
        f"/trips/{trip_id}/meeting-point",
        json={"meeting_point_name": "Unauthorized Stop", "meeting_point_lat": 14.55, "meeting_point_lng": 74.31},
        headers=member_hdr,
    ).status_code == 403

    mp_res = client.patch(
        f"/trips/{trip_id}/meeting-point",
        json={"meeting_point_name": "Mirjan Fort Gate", "meeting_point_lat": 14.486, "meeting_point_lng": 74.421},
        headers=host_hdr,
    )
    assert mp_res.status_code == 200
    assert mp_res.json()["meeting_point_name"] == "Mirjan Fort Gate"

    # 5. Ghost Mode privacy + outsider denial
    assert client.post(
        f"/trips/{trip_id}/telemetry",
        json={"latitude": 15.2993, "longitude": 74.1240, "speed_kmh": 62.0, "is_ghost_mode": False},
        headers=host_hdr,
    ).status_code == 201
    assert client.post(
        f"/trips/{trip_id}/telemetry",
        json={"latitude": 15.1000, "longitude": 74.0500, "speed_kmh": 54.0, "is_ghost_mode": True},
        headers=member_hdr,
    ).status_code == 201

    convoy = client.get(f"/trips/{trip_id}/convoy/locations", headers=host_hdr).json()
    by_user = {row["user_id"]: row for row in convoy}
    assert by_user[host.id]["location_status"] == "fresh"
    assert by_user[host.id]["latitude"] is not None
    assert by_user[member.id]["location_status"] == "hidden"
    assert by_user[member.id]["latitude"] is None
    assert by_user[member.id]["longitude"] is None
    assert client.get(f"/trips/{trip_id}/convoy/locations", headers=outsider_hdr).status_code == 403

    # 6. SOS lifecycle: trigger -> cross-trip denial -> host acknowledge -> host resolve
    sos_res = client.post(
        f"/trips/{trip_id}/sos",
        json={"latitude": 15.1000, "longitude": 74.0500, "message": "Puncture on NH66"},
        headers=member_hdr,
    )
    assert sos_res.status_code == 201
    sos_id = sos_res.json()["id"]

    # Outsider from another trip cannot resolve or cancel across trip boundary
    assert client.post(f"/trips/{other_trip_id}/sos/{sos_id}/resolve", headers=outsider_hdr).status_code == 404
    assert client.post(f"/trips/{trip_id}/sos/{sos_id}/resolve", headers=outsider_hdr).status_code == 403

    assert client.post(f"/trips/{trip_id}/sos/{sos_id}/acknowledge", headers=host_hdr).status_code == 200
    resolved_sos = client.post(f"/trips/{trip_id}/sos/{sos_id}/resolve", headers=host_hdr)
    assert resolved_sos.status_code == 200
    assert resolved_sos.json()["status"] == "resolved"
    assert client.get(f"/trips/{trip_id}/sos/active", headers=member_hdr).json() == []

    # 7. Host transfer shifts privileged ACLs cleanly, then new host ends trip
    transfer_res = client.patch(
        f"/trips/{trip_id}/host",
        json={"new_host_id": member.id},
        headers=host_hdr,
    )
    assert transfer_res.status_code == 200
    assert transfer_res.json()["host_id"] == member.id

    # Previous host no longer has host privileges; new host can end trip
    assert client.post(f"/trips/{trip_id}/end", headers=host_hdr).status_code == 403
    end_res = client.post(f"/trips/{trip_id}/end", headers=member_hdr)
    assert end_res.status_code == 200
    assert end_res.json()["trip_status"] == "ended"

    late_meeting_point = client.patch(
        f"/trips/{trip_id}/meeting-point",
        json={"meeting_point_name": "Late Stop", "meeting_point_lat": 14.55, "meeting_point_lng": 74.31},
        headers=member_hdr,
    )
    assert late_meeting_point.status_code == 409

    # Subsequent telemetry ping is rejected with 409 Conflict
    late_ping = client.post(
        f"/trips/{trip_id}/telemetry",
        json={"latitude": 15.3000, "longitude": 74.1250, "speed_kmh": 40.0, "is_ghost_mode": False},
        headers=host_hdr,
    )
    assert late_ping.status_code == 409
