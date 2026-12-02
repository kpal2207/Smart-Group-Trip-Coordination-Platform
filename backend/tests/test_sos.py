"""Tests for SOS alerts, authorization, and cross-trip isolation."""
import pytest
from datetime import datetime, timezone
from app.models.user import User
from app.services.auth import hash_password, create_access_token


def _create_user(db, email, name):
    user = User(
        email=email,
        name=name,
        password_hash=hash_password("Password123!"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


def _auth_header(client, user):
    res = client.post("/auth/login", json={"email": user.email, "password": "Password123!"})
    token = res.json()["access_token"]
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
def test_setup(db, client):
    # Host of trip 1
    host = _create_user(db, "host@example.com", "Trip Host")
    host_header = _auth_header(client, host)

    # Member of trip 1
    member = _create_user(db, "member@example.com", "Trip Member")
    member_header = _auth_header(client, member)

    # Another member of trip 1
    other_member = _create_user(db, "other@example.com", "Other Member")
    other_header = _auth_header(client, other_member)

    # Outsider (not in trip 1)
    outsider = _create_user(db, "outsider@example.com", "Outsider")
    outsider_header = _auth_header(client, outsider)

    # Host creates trip 1
    res1 = client.post(
        "/trips/",
        json={
            "title": "Highway Convoy 1",
            "destination": "Goa",
            "start_date": "2026-12-01",
            "end_date": "2026-12-10",
        },
        headers=host_header,
    )
    assert res1.status_code == 201
    trip1 = res1.json()
    trip1_code = trip1["trip_code"]
    trip1_id = trip1["id"]

    # Member & other_member join trip 1
    client.post("/trips/join", json={"trip_code": trip1_code}, headers=member_header)
    client.post("/trips/join", json={"trip_code": trip1_code}, headers=other_header)

    # Outsider creates trip 2
    res2 = client.post(
        "/trips/",
        json={
            "title": "Mountain Convoy 2",
            "destination": "Manali",
            "start_date": "2026-12-05",
            "end_date": "2026-12-15",
        },
        headers=outsider_header,
    )
    assert res2.status_code == 201
    trip2_id = res2.json()["id"]

    return {
        "host": host,
        "host_header": host_header,
        "member": member,
        "member_header": member_header,
        "other_member": other_member,
        "other_header": other_header,
        "outsider": outsider,
        "outsider_header": outsider_header,
        "trip1_id": trip1_id,
        "trip2_id": trip2_id,
    }


def test_create_sos_alert_success(client, test_setup):
    t = test_setup
    payload = {
        "latitude": 15.2993,
        "longitude": 74.1240,
        "message": "Flat tire on NH66 near Karwar, need assistance!",
    }
    res = client.post(f"/trips/{t['trip1_id']}/sos", json=payload, headers=t["member_header"])
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["trip_id"] == t["trip1_id"]
    assert data["user_id"] == t["member"].id
    assert data["user_name"] == "Trip Member"
    assert data["status"] == "active"
    assert data["latitude"] == 15.2993
    assert data["longitude"] == 74.1240
    assert data["message"] == "Flat tire on NH66 near Karwar, need assistance!"
    assert data["created_at"] is not None


def test_create_sos_alert_optional_fields(client, test_setup):
    t = test_setup
    res = client.post(f"/trips/{t['trip1_id']}/sos", json={}, headers=t["member_header"])
    assert res.status_code == 201, res.text
    data = res.json()
    assert data["status"] == "active"
    assert data["latitude"] is None
    assert data["longitude"] is None
    assert data["message"] is None


def test_create_sos_alert_forbidden_for_non_member(client, test_setup):
    t = test_setup
    res = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Help!"},
        headers=t["outsider_header"],
    )
    assert res.status_code == 403
    assert "active member" in res.json()["detail"].lower()


def test_get_active_sos_alerts(client, test_setup):
    t = test_setup
    # Member triggers an alert
    r1 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Need jump start"},
        headers=t["member_header"],
    )
    assert r1.status_code == 201

    # Host triggers another alert
    r2 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Engine overheating"},
        headers=t["host_header"],
    )
    assert r2.status_code == 201

    # Other member lists active alerts
    res = client.get(f"/trips/{t['trip1_id']}/sos/active", headers=t["other_header"])
    assert res.status_code == 200
    alerts = res.json()
    assert len(alerts) == 2
    assert all(a["status"] == "active" for a in alerts)


def test_get_active_sos_alerts_forbidden_for_non_member(client, test_setup):
    t = test_setup
    res = client.get(f"/trips/{t['trip1_id']}/sos/active", headers=t["outsider_header"])
    assert res.status_code == 403


def test_cancel_sos_alert_by_creator(client, test_setup):
    t = test_setup
    # Member creates alert
    r1 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Tire issue resolved"},
        headers=t["member_header"],
    )
    sos_id = r1.json()["id"]

    # Member cancels own alert
    cancel_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["member_header"],
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"
    assert cancel_res.json()["resolved_at"] is not None

    # Verify active list no longer includes cancelled alert
    active_res = client.get(f"/trips/{t['trip1_id']}/sos/active", headers=t["member_header"])
    assert not any(a["id"] == sos_id for a in active_res.json())


def test_cancel_sos_alert_by_host(client, test_setup):
    t = test_setup
    # Member creates alert
    r1 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Minor issue"},
        headers=t["member_header"],
    )
    sos_id = r1.json()["id"]

    # Host cancels member's alert
    cancel_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["host_header"],
    )
    assert cancel_res.status_code == 200
    assert cancel_res.json()["status"] == "cancelled"


def test_cancel_sos_alert_forbidden_for_unauthorized_member(client, test_setup):
    t = test_setup
    # Member creates alert
    r1 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Stuck"},
        headers=t["member_header"],
    )
    sos_id = r1.json()["id"]

    # Other member (neither creator nor host) attempts to cancel
    cancel_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["other_header"],
    )
    assert cancel_res.status_code == 403
    assert "creator or the trip host" in cancel_res.json()["detail"]


def test_sos_cross_trip_isolation(client, test_setup):
    t = test_setup
    # Alert created in trip 1
    r1 = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Alert in Trip 1"},
        headers=t["member_header"],
    )
    sos_id = r1.json()["id"]

    # Outsider tries to cancel trip 1 alert via trip 2 endpoint
    res = client.post(
        f"/trips/{t['trip2_id']}/sos/{sos_id}/cancel",
        headers=t["outsider_header"],
    )
    assert res.status_code == 404
    assert "not found in this trip" in res.json()["detail"].lower()

    # Outsider tries to resolve or acknowledge trip 1 alert via trip 2 endpoint
    resolve_res = client.post(
        f"/trips/{t['trip2_id']}/sos/{sos_id}/resolve",
        headers=t["outsider_header"],
    )
    assert resolve_res.status_code == 404

    ack_res = client.post(
        f"/trips/{t['trip2_id']}/sos/{sos_id}/acknowledge",
        headers=t["outsider_header"],
    )
    assert ack_res.status_code == 404


def test_create_sos_notifies_other_members(client, test_setup):
    t = test_setup
    res = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"latitude": 15.301, "longitude": 74.128, "message": "Brake failure"},
        headers=t["member_header"],
    )
    assert res.status_code == 201

    host_notifs = client.get("/notifications", headers=t["host_header"]).json()
    other_notifs = client.get("/notifications", headers=t["other_header"]).json()
    member_notifs = client.get("/notifications", headers=t["member_header"]).json()
    outsider_notifs = client.get("/notifications", headers=t["outsider_header"]).json()

    assert any(n["notification_type"] == "sos_triggered" for n in host_notifs)
    assert any(n["notification_type"] == "sos_triggered" for n in other_notifs)
    assert not any(n["notification_type"] == "sos_triggered" for n in member_notifs)
    assert len(outsider_notifs) == 0


def test_acknowledge_and_resolve_sos_alert_by_host(client, test_setup):
    t = test_setup
    create_res = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"latitude": 15.2993, "longitude": 74.1240, "message": "Need tow"},
        headers=t["member_header"],
    )
    assert create_res.status_code == 201
    sos_id = create_res.json()["id"]

    # Non-host member cannot acknowledge or resolve
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/acknowledge",
        headers=t["other_header"],
    ).status_code == 403
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/resolve",
        headers=t["member_header"],
    ).status_code == 403

    # Host acknowledges while alert remains active
    ack_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/acknowledge",
        headers=t["host_header"],
    )
    assert ack_res.status_code == 200
    assert ack_res.json()["status"] == "active"

    # Host resolves alert
    resolve_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/resolve",
        headers=t["host_header"],
    )
    assert resolve_res.status_code == 200
    resolved = resolve_res.json()
    assert resolved["status"] == "resolved"
    assert resolved["resolved_at"] is not None

    # Resolved alert leaves active list and notifies creator
    active_res = client.get(f"/trips/{t['trip1_id']}/sos/active", headers=t["member_header"])
    assert not any(a["id"] == sos_id for a in active_res.json())

    member_notifs = client.get("/notifications", headers=t["member_header"]).json()
    notif_types = {n["notification_type"] for n in member_notifs}
    assert {"sos_acknowledged", "sos_resolved"}.issubset(notif_types)

    # Re-resolving or acknowledging an already resolved alert returns 409 Conflict
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/resolve",
        headers=t["host_header"],
    ).status_code == 409
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/acknowledge",
        headers=t["host_header"],
    ).status_code == 409


def test_cancel_already_resolved_alert_returns_409_and_preserves_status(client, test_setup):
    t = test_setup
    create_res = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "Battery dead"},
        headers=t["member_header"],
    )
    assert create_res.status_code == 201
    sos_id = create_res.json()["id"]

    # Host resolves first
    resolve_res = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/resolve",
        headers=t["host_header"],
    )
    assert resolve_res.status_code == 200
    assert resolve_res.json()["status"] == "resolved"

    # Subsequent cancel must fail with 409 and leave alert resolved
    cancel_after_resolve = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["member_header"],
    )
    assert cancel_after_resolve.status_code == 409
    assert "only active sos alerts" in cancel_after_resolve.json()["detail"].lower()

    from app.models.sos import SOSAlert, SOSStatus
    # Reload via active DB session fixture not passed directly, verify active list + db via another request:
    # Attempting resolve again also gets 409; verify host cannot cancel resolved either
    host_cancel = client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["host_header"],
    )
    assert host_cancel.status_code == 409


def test_resolve_already_cancelled_alert_and_re_cancel_return_409(client, test_setup):
    t = test_setup
    create_res = client.post(
        f"/trips/{t['trip1_id']}/sos",
        json={"message": "False alarm"},
        headers=t["member_header"],
    )
    sos_id = create_res.json()["id"]

    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["member_header"],
    ).status_code == 200

    # Re-cancelling or resolving a cancelled alert returns 409 Conflict
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/cancel",
        headers=t["host_header"],
    ).status_code == 409
    assert client.post(
        f"/trips/{t['trip1_id']}/sos/{sos_id}/resolve",
        headers=t["host_header"],
    ).status_code == 409


def test_concurrent_cancel_and_resolve_returns_one_winner_and_one_409(tmp_path, monkeypatch):
    """Simulate overlapping cancel/resolve requests after both observe active status; second loses with 409."""
    from datetime import date
    from fastapi import HTTPException
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker

    from app.database import Base
    from app.models.expense import Notification
    from app.models.sos import SOSAlert, SOSStatus
    from app.models.trip import MemberRole, Trip, TripMember
    from app.routers import sos as sos_router

    db_file = tmp_path / "sos_concurrency.db"
    race_engine = create_engine(
        f"sqlite:///{db_file}",
        connect_args={"check_same_thread": False, "timeout": 15},
    )
    RaceSession = sessionmaker(autocommit=False, autoflush=False, bind=race_engine)
    Base.metadata.create_all(bind=race_engine)

    with RaceSession() as seed_db:
        host = _create_user(seed_db, "race_host@example.com", "Race Host")
        member = _create_user(seed_db, "race_member@example.com", "Race Member")
        trip = Trip(
            title="Race Trip",
            destination="Goa",
            start_date=date(2026, 12, 1),
            end_date=date(2026, 12, 10),
            host_id=host.id,
            trip_code="RACE1234",
        )
        seed_db.add(trip)
        seed_db.flush()
        seed_db.add_all([
            TripMember(trip_id=trip.id, user_id=host.id, role=MemberRole.host),
            TripMember(trip_id=trip.id, user_id=member.id, role=MemberRole.member),
        ])
        alert = SOSAlert(
            trip_id=trip.id,
            user_id=member.id,
            status=SOSStatus.active,
            latitude=15.3,
            longitude=74.1,
            message="Simultaneous cancel & resolve test",
        )
        seed_db.add(alert)
        seed_db.commit()
        trip_id, sos_id, host_id, member_id = trip.id, alert.id, host.id, member.id

    original_apply = sos_router._apply_active_sos_transition
    interleaved = {"done": False}

    def interleaved_apply(db, alert_obj, *, target_status, conflict_detail, update_resolved_at):
        # On the first transition (resolve), commit a competing cancel in another session
        # AFTER resolve already read alert_obj.status == active, proving the conditional UPDATE catches it.
        if not interleaved["done"]:
            interleaved["done"] = True
            with RaceSession() as competing_db:
                competing_member = competing_db.query(User).filter(User.id == member_id).first()
                competing_out = sos_router.cancel_sos_alert(
                    trip_id, sos_id, db=competing_db, current_user=competing_member
                )
                assert competing_out.status == "cancelled"
        return original_apply(
            db,
            alert_obj,
            target_status=target_status,
            conflict_detail=conflict_detail,
            update_resolved_at=update_resolved_at,
        )

    monkeypatch.setattr(sos_router, "_apply_active_sos_transition", interleaved_apply)

    with RaceSession() as host_session:
        host_user = host_session.query(User).filter(User.id == host_id).first()
        try:
            sos_router.resolve_sos_alert(trip_id, sos_id, db=host_session, current_user=host_user)
            raise AssertionError("Expected 409 Conflict when alert was cancelled concurrently")
        except HTTPException as exc:
            assert exc.status_code == 409
            assert "only active sos alerts" in exc.detail.lower()

    with RaceSession() as verify_db:
        final_alert = verify_db.query(SOSAlert).filter(SOSAlert.id == sos_id).first()
        notifs = verify_db.query(Notification).filter(Notification.trip_id == trip_id).all()
        assert final_alert.status == SOSStatus.cancelled
        assert len(notifs) == 0

    race_engine.dispose()


def test_realtime_rls_migration_policies_present():
    """Verify Sprint 4 SOS Realtime RLS policies use trusted top-level email claims and protect sos_alerts."""
    import importlib.util
    import inspect
    from pathlib import Path

    migration_path = (
        Path(__file__).resolve().parents[1]
        / "alembic"
        / "versions"
        / "c8d9e0f1a2b3_add_sos_realtime_rls_policies.py"
    )
    spec = importlib.util.spec_from_file_location("sos_realtime_rls_migration", migration_path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)

    upgrade_sql = inspect.getsource(module.upgrade)
    assert module.down_revision == "b7c8d9e0f1a2"
    assert "user_metadata" not in upgrade_sql
    assert "auth.jwt() ->> 'email'" in upgrade_sql
    assert "sos_members_select_private_channel" in upgrade_sql
    assert "sos_members_insert_private_channel" in upgrade_sql
    assert "sos_alerts_members_select" in upgrade_sql
    assert "ALTER TABLE public.sos_alerts ENABLE ROW LEVEL SECURITY;" in upgrade_sql
    assert "ALTER PUBLICATION supabase_realtime ADD TABLE public.sos_alerts;" in upgrade_sql
    assert "realtime.topic() = ('sos-alerts:' || tm.trip_id::text)" in upgrade_sql
    assert "ALTER TABLE realtime.messages ENABLE ROW LEVEL SECURITY" not in upgrade_sql

    downgrade_sql = inspect.getsource(module.downgrade)
    assert 'DROP POLICY IF EXISTS "sos_members_select_private_channel" ON realtime.messages;' in downgrade_sql
    assert 'DROP POLICY IF EXISTS "sos_members_insert_private_channel" ON realtime.messages;' in downgrade_sql
    assert 'DROP POLICY IF EXISTS "sos_alerts_members_select" ON public.sos_alerts;' in downgrade_sql
    assert "DISABLE ROW LEVEL SECURITY" not in downgrade_sql
    assert "ALTER PUBLICATION supabase_realtime DROP TABLE" not in downgrade_sql
