"""Sprint 3 tests for host transfer and host-only trip member controls."""

import pytest

from app.models.trip import MemberRole, TripMember
from app.models.user import User
from app.services.auth import hash_password


VALID_TRIP = {
    "title": "Host Controls Test Trip",
    "description": "Membership authorization regression tests",
    "destination": "Goa, India",
    "start_date": "2026-12-15",
    "end_date": "2026-12-20",
}


@pytest.fixture
def host_control_trip(client, auth_header, auth_header_second):
    """Create a trip with a host and one regular member."""
    created = client.post("/trips/", json=VALID_TRIP, headers=auth_header)
    assert created.status_code == 201, created.text
    trip = created.json()

    joined = client.post(
        "/trips/join",
        json={"trip_code": trip["trip_code"]},
        headers=auth_header_second,
    )
    assert joined.status_code == 200, joined.text
    return trip


@pytest.fixture
def outsider_user(db):
    user = User(
        name="Outside User",
        email="outside@example.com",
        password_hash=hash_password("Test1234!"),
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return user


@pytest.fixture
def outsider_auth_header(client, outsider_user):
    response = client.post(
        "/auth/login",
        json={"email": "outside@example.com", "password": "Test1234!"},
    )
    assert response.status_code == 200, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


def test_member_list_is_visible_to_members_and_contains_names(
    client, auth_header, auth_header_second, host_control_trip, test_user, second_user
):
    response = client.get(
        f"/trips/{host_control_trip['id']}/members", headers=auth_header
    )

    assert response.status_code == 200, response.text
    members = response.json()
    assert len(members) == 2
    assert {item["user_id"] for item in members} == {test_user.id, second_user.id}
    assert {item["name"] for item in members} == {test_user.name, second_user.name}
    assert sum(item["role"] == "host" for item in members) == 1

    # A regular member may view the member roster too.
    member_view = client.get(
        f"/trips/{host_control_trip['id']}/members", headers=auth_header_second
    )
    assert member_view.status_code == 200


def test_host_transfer_promotes_new_host_and_keeps_exactly_one_host(
    client, auth_header, host_control_trip, test_user, second_user, db
):
    response = client.patch(
        f"/trips/{host_control_trip['id']}/host",
        json={"new_host_id": second_user.id},
        headers=auth_header,
    )

    assert response.status_code == 200, response.text
    assert response.json()["host_id"] == second_user.id

    memberships = (
        db.query(TripMember)
        .filter(TripMember.trip_id == host_control_trip["id"])
        .all()
    )
    host_memberships = [m for m in memberships if m.role == MemberRole.host]
    assert len(host_memberships) == 1
    assert host_memberships[0].user_id == second_user.id

    former_host = next(m for m in memberships if m.user_id == test_user.id)
    assert former_host.role == MemberRole.member


def test_non_host_cannot_transfer_host_ownership(
    client, auth_header_second, host_control_trip, test_user, second_user
):
    response = client.patch(
        f"/trips/{host_control_trip['id']}/host",
        json={"new_host_id": test_user.id},
        headers=auth_header_second,
    )
    assert response.status_code == 403


def test_host_cannot_transfer_ownership_to_non_member(
    client, auth_header, host_control_trip, outsider_user
):
    response = client.patch(
        f"/trips/{host_control_trip['id']}/host",
        json={"new_host_id": outsider_user.id},
        headers=auth_header,
    )
    assert response.status_code == 404


def test_host_cannot_transfer_ownership_to_themself(
    client, auth_header, host_control_trip, test_user
):
    response = client.patch(
        f"/trips/{host_control_trip['id']}/host",
        json={"new_host_id": test_user.id},
        headers=auth_header,
    )
    assert response.status_code == 400


def test_host_can_remove_regular_member(
    client, auth_header, host_control_trip, second_user, test_user
):
    response = client.delete(
        f"/trips/{host_control_trip['id']}/members/{second_user.id}",
        headers=auth_header,
    )

    assert response.status_code == 200, response.text
    assert response.json()["removed_user_id"] == second_user.id

    remaining = client.get(
        f"/trips/{host_control_trip['id']}/members", headers=auth_header
    )
    assert remaining.status_code == 200
    assert [item["user_id"] for item in remaining.json()] == [test_user.id]


def test_non_host_cannot_remove_another_member(
    client, auth_header_second, host_control_trip, test_user
):
    response = client.delete(
        f"/trips/{host_control_trip['id']}/members/{test_user.id}",
        headers=auth_header_second,
    )
    assert response.status_code == 403


def test_host_cannot_remove_themself_or_current_host(
    client, auth_header, host_control_trip, test_user
):
    response = client.delete(
        f"/trips/{host_control_trip['id']}/members/{test_user.id}",
        headers=auth_header,
    )
    assert response.status_code == 409

    members = client.get(
        f"/trips/{host_control_trip['id']}/members", headers=auth_header
    )
    assert members.status_code == 200
    assert sum(item["role"] == "host" for item in members.json()) == 1


def test_outsider_cannot_read_or_manage_trip_members(
    client, outsider_auth_header, host_control_trip, second_user
):
    trip_id = host_control_trip["id"]
    assert client.get(
        f"/trips/{trip_id}/members", headers=outsider_auth_header
    ).status_code == 404
    assert client.patch(
        f"/trips/{trip_id}/host",
        json={"new_host_id": second_user.id},
        headers=outsider_auth_header,
    ).status_code == 404
    assert client.delete(
        f"/trips/{trip_id}/members/{second_user.id}",
        headers=outsider_auth_header,
    ).status_code == 404


def test_host_controls_require_authentication(client, host_control_trip, second_user):
    trip_id = host_control_trip["id"]
    assert client.get(f"/trips/{trip_id}/members").status_code == 401
    assert client.patch(
        f"/trips/{trip_id}/host", json={"new_host_id": second_user.id}
    ).status_code == 401
    assert client.delete(f"/trips/{trip_id}/members/{second_user.id}").status_code == 401
