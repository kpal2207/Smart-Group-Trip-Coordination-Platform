"""
Tests for Sprint 3 — Trip RSVP, Deadline Enforcement, and Host Summary.

Covers:
- Creating a trip with and without an RSVP deadline
- Submitting/updating RSVP ('going', 'maybe', 'declined') before the deadline
- Rejecting late RSVPs (400 Bad Request) after the RSVP deadline passes
- Preserving previous RSVP status when a late RSVP is rejected
- Host RSVP summary counts (total_members, going, maybe, declined, pending)
- Host-only RSVP deadline updates (extending a deadline unlocks RSVP again; non-host gets 403)
- Outsider / non-member access rejection (404)
"""

from datetime import datetime, timedelta, timezone


def _create_trip(client, auth_header, rsvp_deadline=None):
    payload = {
        "title": "Sprint 3 Convoy Trip",
        "description": "Testing RSVP deadline and host summary",
        "destination": "Munnar, Kerala",
        "start_date": "2026-12-20",
        "end_date": "2026-12-24",
    }
    if rsvp_deadline is not None:
        payload["rsvp_deadline"] = rsvp_deadline
    return client.post("/trips/", json=payload, headers=auth_header)


class TestRSVPBeforeAndAfterDeadline:

    def test_rsvp_before_deadline_succeeds_and_updates_summary(
        self, client, auth_header, auth_header_second
    ):
        future_deadline = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
        create_res = _create_trip(client, auth_header, rsvp_deadline=future_deadline)
        assert create_res.status_code == 201
        trip = create_res.json()
        trip_id = trip["id"]
        assert trip["rsvp_deadline"] is not None

        # Second user joins
        join_res = client.post(
            "/trips/join",
            json={"trip_code": trip["trip_code"]},
            headers=auth_header_second,
        )
        assert join_res.status_code == 200

        # Initial summary: 2 pending
        summary_res = client.get(f"/trips/{trip_id}/rsvp-summary", headers=auth_header)
        assert summary_res.status_code == 200
        summary = summary_res.json()
        assert summary["is_deadline_passed"] is False
        assert summary["counts"] == {
            "total_members": 2,
            "going": 0,
            "maybe": 0,
            "declined": 0,
            "pending": 2,
        }

        # Host RSVPs going
        rsvp1 = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "going"},
            headers=auth_header,
        )
        assert rsvp1.status_code == 200
        assert rsvp1.json()["rsvp_status"] == "going"
        assert rsvp1.json()["rsvp_updated_at"] is not None

        # Second member RSVPs maybe, then changes to declined before deadline
        rsvp2 = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "maybe"},
            headers=auth_header_second,
        )
        assert rsvp2.status_code == 200
        assert rsvp2.json()["rsvp_status"] == "maybe"

        rsvp2_change = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "declined"},
            headers=auth_header_second,
        )
        assert rsvp2_change.status_code == 200
        assert rsvp2_change.json()["rsvp_status"] == "declined"

        # Host summary reflects exact counts and does not expose member emails
        updated_summary = client.get(f"/trips/{trip_id}/rsvp-summary", headers=auth_header).json()
        assert updated_summary["my_rsvp_status"] == "going"
        assert all("email" not in m for m in updated_summary["members"])
        assert updated_summary["counts"] == {
            "total_members": 2,
            "going": 1,
            "maybe": 0,
            "declined": 1,
            "pending": 0,
        }

    def test_late_rsvp_after_deadline_is_rejected_and_preserves_previous_status(
        self, client, auth_header, auth_header_second
    ):
        # Create trip with future deadline, let user 2 join and RSVP 'going', then expire deadline
        future_deadline = (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat()
        trip = _create_trip(client, auth_header, rsvp_deadline=future_deadline).json()
        trip_id = trip["id"]

        client.post(
            "/trips/join",
            json={"trip_code": trip["trip_code"]},
            headers=auth_header_second,
        )
        assert (
            client.put(
                f"/trips/{trip_id}/rsvp",
                json={"status": "going"},
                headers=auth_header_second,
            ).status_code
            == 200
        )

        # Host moves deadline into the past
        past_deadline = (datetime.now(timezone.utc) - timedelta(minutes=5)).isoformat()
        patch_res = client.patch(
            f"/trips/{trip_id}/rsvp-deadline",
            json={"rsvp_deadline": past_deadline},
            headers=auth_header,
        )
        assert patch_res.status_code == 200

        # Late RSVP from second user must be rejected
        late_res = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "declined"},
            headers=auth_header_second,
        )
        assert late_res.status_code == 400
        assert "deadline" in late_res.json()["detail"].lower()

        # Host also cannot submit a late RSVP after deadline passes
        late_host_res = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "going"},
            headers=auth_header,
        )
        assert late_host_res.status_code == 400

        # Summary reports is_deadline_passed=True and preserves previous statuses (1 going, 1 pending)
        summary = client.get(f"/trips/{trip_id}/rsvp-summary", headers=auth_header).json()
        assert summary["is_deadline_passed"] is True
        assert summary["counts"] == {
            "total_members": 2,
            "going": 1,
            "maybe": 0,
            "declined": 0,
            "pending": 1,
        }

    def test_extending_deadline_unlocks_rsvp_and_non_host_cannot_change_deadline(
        self, client, auth_header, auth_header_second
    ):
        past_deadline = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
        trip = _create_trip(client, auth_header, rsvp_deadline=past_deadline).json()
        trip_id = trip["id"]

        client.post(
            "/trips/join",
            json={"trip_code": trip["trip_code"]},
            headers=auth_header_second,
        )

        # Non-host cannot modify deadline
        forbidden = client.patch(
            f"/trips/{trip_id}/rsvp-deadline",
            json={"rsvp_deadline": None},
            headers=auth_header_second,
        )
        assert forbidden.status_code == 403

        # Member is initially blocked
        assert (
            client.put(
                f"/trips/{trip_id}/rsvp",
                json={"status": "going"},
                headers=auth_header_second,
            ).status_code
            == 400
        )

        # Host extends deadline into the future
        new_deadline = (datetime.now(timezone.utc) + timedelta(days=1)).isoformat()
        assert (
            client.patch(
                f"/trips/{trip_id}/rsvp-deadline",
                json={"rsvp_deadline": new_deadline},
                headers=auth_header,
            ).status_code
            == 200
        )

        # Member can now RSVP
        ok_res = client.put(
            f"/trips/{trip_id}/rsvp",
            json={"status": "going"},
            headers=auth_header_second,
        )
        assert ok_res.status_code == 200
        assert ok_res.json()["rsvp_status"] == "going"

    def test_outsider_cannot_rsvp_or_read_summary(self, client, auth_header, auth_header_second):
        trip = _create_trip(client, auth_header).json()
        trip_id = trip["id"]

        assert (
            client.put(
                f"/trips/{trip_id}/rsvp",
                json={"status": "going"},
                headers=auth_header_second,
            ).status_code
            == 404
        )
        assert (
            client.get(
                f"/trips/{trip_id}/rsvp-summary",
                headers=auth_header_second,
            ).status_code
            == 404
        )

    def test_invalid_rsvp_status_rejected(self, client, auth_header):
        trip = _create_trip(client, auth_header).json()
        res = client.put(
            f"/trips/{trip['id']}/rsvp",
            json={"status": "unknown_status"},
            headers=auth_header,
        )
        assert res.status_code == 422

    def test_rsvp_deadline_returns_explicit_utc_offset_and_preserves_round_trip(
        self, client, auth_header
    ):
        # 6:00 PM IST (+05:30) == 12:30 PM UTC
        ist_deadline = "2026-12-30T18:00:00+05:30"
        expected_utc = datetime(2026, 12, 30, 12, 30, 0, tzinfo=timezone.utc)

        create_res = _create_trip(client, auth_header, rsvp_deadline=ist_deadline)
        assert create_res.status_code == 201
        created = create_res.json()
        trip_id = created["id"]

        for raw_deadline in [
            created["rsvp_deadline"],
            client.get(f"/trips/{trip_id}", headers=auth_header).json()["rsvp_deadline"],
            client.get(f"/trips/{trip_id}/rsvp-summary", headers=auth_header).json()["rsvp_deadline"],
        ]:
            assert raw_deadline.endswith("Z") or raw_deadline.endswith("+00:00")
            normalized_deadline = (
                f"{raw_deadline[:-1]}+00:00"
                if raw_deadline.endswith("Z")
                else raw_deadline
            )
            assert datetime.fromisoformat(normalized_deadline) == expected_utc

        # Re-saving the unchanged returned deadline preserves the exact cutoff instant
        returned_deadline = created["rsvp_deadline"]
        patch_res = client.patch(
            f"/trips/{trip_id}/rsvp-deadline",
            json={"rsvp_deadline": returned_deadline},
            headers=auth_header,
        )
        assert patch_res.status_code == 200
        patched_deadline = patch_res.json()["rsvp_deadline"]
        assert patched_deadline.endswith("Z") or patched_deadline.endswith("+00:00")
        normalized_patched = (
            f"{patched_deadline[:-1]}+00:00"
            if patched_deadline.endswith("Z")
            else patched_deadline
        )
        assert datetime.fromisoformat(normalized_patched) == expected_utc
