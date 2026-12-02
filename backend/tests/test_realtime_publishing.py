"""Server-attested Realtime messages and per-user abuse limits.

Messages are captured at the single publishing seam (app.services.realtime._send).
The PostgreSQL suite (test_database_security.py) separately proves that the
messages land in realtime.messages and that browsers can only receive them.
"""

from datetime import datetime, timedelta, timezone

import pytest

from app.models.user import User
from app.services import realtime
from tests.conftest import bearer_header_for


@pytest.fixture
def sent(monkeypatch):
    messages = []
    monkeypatch.setattr(realtime, "_send", lambda db, topic, event, payload: messages.append((topic, event, payload)))
    return messages


@pytest.fixture
def trip(client, auth_header, auth_header_second):
    today = datetime.now(timezone.utc).date()
    created = client.post("/trips/", headers=auth_header, json={
        "title": "Convoy", "destination": "Goa",
        "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat(),
    }).json()
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": created["trip_code"]}).status_code == 200
    return created


PING = {"latitude": 15.4989, "longitude": 73.8278, "speed_kmh": 42.5, "heading": 90}


def _ping(client, trip, headers, **overrides):
    return client.post(f"/trips/{trip['id']}/telemetry", headers=headers, json={**PING, **overrides})


def test_convoy_pings_carry_the_token_identity_not_client_claims(client, trip, auth_header_second, second_user, test_user, sent):
    response = _ping(client, trip, auth_header_second, user_id=test_user.id, name="Host (forged)")
    assert response.status_code == 201
    [(topic, event, payload)] = sent
    assert (topic, event) == (f"convoy:{trip['id']}:1", "telemetry_ping")
    assert payload["user_id"] == second_user.id
    assert payload["name"] == second_user.name
    assert (payload["latitude"], payload["longitude"]) == (PING["latitude"], PING["longitude"])


def test_ghost_mode_pings_never_publish_coordinates(client, trip, auth_header, sent):
    assert _ping(client, trip, auth_header, is_ghost_mode=True).status_code == 201
    payload = sent[0][2]
    assert payload["latitude"] is None and payload["longitude"] is None
    assert payload["is_ghost_mode"] is True and payload["location_status"] == "hidden"


def test_removing_a_member_moves_live_gps_to_a_new_channel(client, trip, auth_header, auth_header_second, second_user, sent):
    assert client.get(f"/trips/{trip['id']}", headers=auth_header).json()["realtime_epoch"] == 1
    assert client.delete(f"/trips/{trip['id']}/members/{second_user.id}", headers=auth_header).status_code == 200
    assert (f"trip-lifecycle:{trip['id']}", "trip_changed", {"trip_id": trip["id"], "reason": "members_changed"}) in sent
    assert client.get(f"/trips/{trip['id']}", headers=auth_header).json()["realtime_epoch"] == 2

    sent.clear()
    assert _ping(client, trip, auth_header).status_code == 201
    assert sent[0][0] == f"convoy:{trip['id']}:2"
    # The removed member can neither send pings nor learn the new channel.
    assert _ping(client, trip, auth_header_second).status_code == 403
    assert client.get(f"/trips/{trip['id']}", headers=auth_header_second).status_code in (403, 404)


@pytest.mark.parametrize("action, reason", [
    (lambda c, t, h, u: c.post(f"/trips/{t['id']}/end", headers=h), "ended"),
    (lambda c, t, h, u: c.patch(f"/trips/{t['id']}/meeting-point", headers=h, json={
        "meeting_point_name": "Gate", "meeting_point_lat": 15.5, "meeting_point_lng": 73.8}), "updated"),
    (lambda c, t, h, u: c.patch(f"/trips/{t['id']}/host", headers=h, json={"new_host_id": u.id}), "host_changed"),
    (lambda c, t, h, u: c.patch(f"/trips/{t['id']}/rsvp-deadline", headers=h, json={"rsvp_deadline": None}), "updated"),
])
def test_trip_lifecycle_changes_are_announced_by_the_server(client, trip, auth_header, second_user, sent, action, reason):
    assert action(client, trip, auth_header, second_user).status_code == 200
    assert (f"trip-lifecycle:{trip['id']}", "trip_changed", {"trip_id": trip["id"], "reason": reason}) in sent


def test_failed_requests_publish_nothing(client, trip, auth_header, auth_header_second, sent):
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header_second).status_code == 403
    assert client.post(f"/trips/{trip['id']}/end", headers=auth_header).status_code == 200
    sent.clear()
    assert _ping(client, trip, auth_header).status_code == 409
    assert sent == []


def test_sos_lifecycle_signals_carry_only_the_alert_id(client, trip, auth_header, auth_header_second, sent):
    alert = client.post(f"/trips/{trip['id']}/sos", headers=auth_header_second, json={
        "latitude": 15.5, "longitude": 73.8, "message": "Flat tyre near exit 4",
    }).json()
    assert client.post(f"/trips/{trip['id']}/sos/{alert['id']}/acknowledge", headers=auth_header).status_code == 200
    assert client.post(f"/trips/{trip['id']}/sos/{alert['id']}/resolve", headers=auth_header).status_code == 200
    events = [(topic, event, payload) for topic, event, payload in sent if topic.startswith("sos-alerts:")]
    assert [event for _, event, _ in events] == ["sos_triggered", "sos_acknowledged", "sos_resolved"]
    for topic, event, payload in events:
        assert topic == f"sos-alerts:{trip['id']}"
        assert payload == {"alert_id": alert["id"], "event": event}


def test_joining_announces_a_membership_change(client, auth_header, db, sent):
    today = datetime.now(timezone.utc).date()
    created = client.post("/trips/", headers=auth_header, json={
        "title": "Join", "destination": "Pune", "start_date": today.isoformat(), "end_date": today.isoformat(),
    }).json()
    joiner = User(name="Joiner", email="joiner@example.com", password_hash="supabase_managed")
    db.add(joiner)
    db.commit()
    assert client.post("/trips/join", headers=bearer_header_for(joiner), json={"trip_code": created["trip_code"]}).status_code == 200
    assert (f"trip-lifecycle:{created['id']}", "trip_changed", {"trip_id": created["id"], "reason": "members_changed"}) in sent


def test_publishing_is_a_no_op_without_supabase_realtime(client, trip, auth_header):
    # SQLite has no realtime.send(); the request must still succeed.
    assert _ping(client, trip, auth_header).status_code == 201


# --- Abuse limits -------------------------------------------------------------------

def test_gps_pings_are_rate_limited_per_user(client, trip, auth_header, auth_header_second):
    for _ in range(30):
        assert _ping(client, trip, auth_header).status_code == 201
    blocked = _ping(client, trip, auth_header)
    assert blocked.status_code == 429 and int(blocked.headers["retry-after"]) >= 1
    assert _ping(client, trip, auth_header_second).status_code == 201


def test_sos_alerts_are_rate_limited_per_user(client, trip, auth_header_second):
    url = f"/trips/{trip['id']}/sos"
    for _ in range(5):
        assert client.post(url, headers=auth_header_second, json={"message": "help"}).status_code == 201
    assert client.post(url, headers=auth_header_second, json={"message": "help"}).status_code == 429


def test_uploads_are_rate_limited_per_user(client, trip, auth_header, auth_header_second):
    url = f"/trips/{trip['id']}/files"
    for index in range(20):
        response = client.post(url, headers=auth_header, params={"filename": f"n{index}.txt"}, content=b"note")
        assert response.status_code == 201, response.text
    assert client.post(url, headers=auth_header, params={"filename": "x.txt"}, content=b"note").status_code == 429
    assert client.post(url, headers=auth_header_second, params={"filename": "y.txt"}, content=b"note").status_code == 201


# --- Change hints that replace fast polling -----------------------------------------

def _hints(sent, trip):
    return [payload["reason"] for topic, event, payload in sent
            if topic == f"trip-lifecycle:{trip['id']}" and event == "trip_changed"]


def test_successful_writes_announce_the_changed_area(client, trip, auth_header, auth_header_second, sent):
    base = f"/trips/{trip['id']}"
    assert client.post(f"{base}/collaboration/chat", headers=auth_header_second, json={"body": "Leaving at 7"}).status_code == 201
    assert client.post(f"{base}/files", headers=auth_header, params={"filename": "a.txt"}, content=b"hi").status_code == 201
    assert client.post(f"{base}/lists/task", headers=auth_header, json={"title": "Book fuel stop"}).status_code == 201
    assert _hints(sent, trip) == ["collaboration", "files", "lists"]


def test_reads_and_rejected_writes_announce_nothing(client, trip, auth_header, auth_header_second, sent):
    base = f"/trips/{trip['id']}"
    assert client.get(f"{base}/collaboration/chat", headers=auth_header).status_code == 200
    assert client.post(f"{base}/lists/task", headers=auth_header_second, json={"title": "x"}).status_code == 403
    assert client.post(f"{base}/collaboration/chat", headers=auth_header, json={"body": ""}).status_code == 422
    assert _hints(sent, trip) == []
