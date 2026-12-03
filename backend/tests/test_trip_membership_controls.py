"""Sprint 3 tests for host transfer and host-only trip member controls."""

import pytest

from app.models.trip import MemberRole, TripMember
from app.models.user import User
from app.services.auth import create_access_token, hash_password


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
    return {"Authorization": f"Bearer {create_access_token({'sub': outsider_user.email})}"}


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


def _add_equal_expense(client, trip_id, payer, members, headers, amount=90.0, currency=None):
    payload = {
        "title": "Fuel",
        "amount": amount,
        "payer_id": payer.id,
        "split_type": "equal",
        "member_ids": [member.id for member in members],
    }
    if currency:
        payload["currency"] = currency
    created = client.post(f"/trips/{trip_id}/expenses", json=payload, headers=headers)
    assert created.status_code == 201, created.text
    return created.json()


def _member_ids(client, trip_id, headers):
    response = client.get(f"/trips/{trip_id}/members", headers=headers)
    assert response.status_code == 200, response.text
    return [item["user_id"] for item in response.json()]


def test_host_cannot_remove_member_who_is_owed_money(
    client, auth_header, auth_header_second, host_control_trip, second_user, test_user
):
    trip_id = host_control_trip["id"]
    _add_equal_expense(client, trip_id, second_user, [test_user, second_user], auth_header_second)

    response = client.delete(f"/trips/{trip_id}/members/{second_user.id}", headers=auth_header)

    assert response.status_code == 409, response.text
    detail = response.json()["detail"]
    assert "45.00 owed to them" in detail
    assert "Settle up before removing them" in detail
    assert second_user.id in _member_ids(client, trip_id, auth_header)


def test_host_cannot_remove_member_who_owes_money(
    client, auth_header, host_control_trip, second_user, test_user
):
    trip_id = host_control_trip["id"]
    _add_equal_expense(client, trip_id, test_user, [test_user, second_user], auth_header)

    response = client.delete(f"/trips/{trip_id}/members/{second_user.id}", headers=auth_header)

    assert response.status_code == 409, response.text
    assert "45.00 they owe" in response.json()["detail"]
    assert second_user.id in _member_ids(client, trip_id, auth_header)


def test_host_can_remove_member_after_they_settle_up(
    client, auth_header, auth_header_second, host_control_trip, second_user, test_user
):
    trip_id = host_control_trip["id"]
    _add_equal_expense(client, trip_id, test_user, [test_user, second_user], auth_header)
    settled = client.post(
        f"/trips/{trip_id}/settlements",
        json={"payee_id": test_user.id, "amount": 45.0},
        headers=auth_header_second,
    )
    assert settled.status_code == 201, settled.text

    response = client.delete(f"/trips/{trip_id}/members/{second_user.id}", headers=auth_header)

    assert response.status_code == 200, response.text
    assert _member_ids(client, trip_id, auth_header) == [test_user.id]

    dashboard = client.get(f"/trips/{trip_id}/expenses/dashboard", headers=auth_header)
    assert dashboard.status_code == 200, dashboard.text
    assert dashboard.json()["all_balances_cleared"] is True


def test_removal_check_counts_every_currency(db, test_user, second_user, host_control_trip):
    from decimal import Decimal

    from app.models.expense import Expense, ExpenseSplit, Settlement
    from app.services.expense import member_unsettled_balances

    trip_id = host_control_trip["id"]
    expense = Expense(trip_id=trip_id, payer_id=second_user.id, title="Hotel", amount=Decimal("100.00"), currency="EUR")
    db.add(expense)
    db.flush()
    db.add(ExpenseSplit(expense_id=expense.id, user_id=test_user.id, share_amount=Decimal("100.00")))
    db.add(Settlement(trip_id=trip_id, payer_id=test_user.id, payee_id=second_user.id, amount=Decimal("40.00"), currency="EUR"))
    db.add(Settlement(trip_id=trip_id, payer_id=second_user.id, payee_id=test_user.id, amount=Decimal("10.00"), currency="INR"))
    db.commit()

    assert member_unsettled_balances(db, trip_id, second_user.id) == {
        "EUR": Decimal("60.00"),
        "INR": Decimal("10.00"),
    }
    assert member_unsettled_balances(db, trip_id, test_user.id) == {
        "EUR": Decimal("-60.00"),
        "INR": Decimal("-10.00"),
    }
