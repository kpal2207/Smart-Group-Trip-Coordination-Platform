"""Route-wide authorization sweep.

Enumerates every registered API route so that new endpoints are covered
automatically: anonymous callers are rejected, outsiders never reach another
trip's data, ordinary members cannot use host-only planning writes, and
non-admins cannot read admin reports.
"""

from datetime import datetime, timedelta, timezone
import re

import pytest
from fastapi.routing import APIRoute

from app.dependencies.trip_access import require_trip_plan_editor
from app.dependencies.trip_collaboration_access import require_trip_plan_editor as require_collaboration_plan_editor
from app.dependencies.trip_records import require_trip_booking_editor
from app.routers.itinerary import require_trip_plan_editor as require_itinerary_plan_editor
from app.main import app
from app.models.user import User
from app.routers.journal import require_journal_editor
from tests.conftest import bearer_header_for

PUBLIC_PATHS = {"/", "/health"}
HOST_ONLY_DEPENDENCIES = {
    require_trip_plan_editor, require_collaboration_plan_editor, require_trip_booking_editor,
    require_itinerary_plan_editor, require_journal_editor,
}
BODY_METHODS = {"POST", "PUT", "PATCH"}
# Valid bodies for routes whose payload is validated before membership, so the
# sweep exercises the authorization check instead of stopping at a 422.
VALID_BODIES = {
    ("PATCH", "/trips/{trip_id}/meeting-point"): {"meeting_point_name": "Gate", "meeting_point_lat": 15.5, "meeting_point_lng": 73.8},
    ("PATCH", "/trips/{trip_id}/host"): {"new_host_id": 1},
    ("PUT", "/trips/{trip_id}/rsvp"): {"status": "going"},
    ("POST", "/trips/{trip_id}/expenses"): {"title": "Fuel", "amount": "10.00", "payer_id": 1, "member_ids": [1]},
    ("POST", "/trips/{trip_id}/settlements"): {"payee_id": 1, "amount": "5.00"},
    ("POST", "/trips/{trip_id}/telemetry"): {"latitude": 15.5, "longitude": 73.8, "speed_kmh": 40},
}


def _dependency_calls(dependant):
    for sub in dependant.dependencies:
        yield sub.call
        yield from _dependency_calls(sub)


def _routes():
    for route in app.routes:
        if isinstance(route, APIRoute) and route.path not in PUBLIC_PATHS:
            for method in sorted(route.methods - {"HEAD", "OPTIONS"}):
                yield method, route


ROUTES = list(_routes())
TRIP_ROUTES = [(method, route) for method, route in ROUTES if route.path.startswith("/trips/{trip_id}")]
HOST_ONLY_ROUTES = [
    (method, route) for method, route in TRIP_ROUTES
    if HOST_ONLY_DEPENDENCIES & set(_dependency_calls(route.dependant))
]
ADMIN_ROUTES = [(method, route) for method, route in ROUTES if route.path.startswith("/admin")]


def _route_id(item):
    method, route = item
    return f"{method} {route.path}"


def _url(route, trip_id):
    path = route.path.replace("{trip_id}", str(trip_id))
    path = path.replace("{kind}", "task").replace("{currency}", "INR").replace("{day}", "2030-01-01")
    return re.sub(r"\{[a-z_]+\}", "1", path)


def _call(client, method, url, headers, route=None):
    kwargs = {"headers": headers}
    if method in BODY_METHODS:
        kwargs["json"] = VALID_BODIES.get((method, route.path), {}) if route is not None else {}
    if route is not None and (method, route.path) == ("POST", "/trips/{trip_id}/files"):
        kwargs = {"headers": headers, "params": {"filename": "a.txt"}, "content": b"hello"}
    return client.request(method, url, **kwargs)


@pytest.fixture
def host_trip(client, auth_header, auth_header_second):
    today = datetime.now(timezone.utc).date()
    response = client.post("/trips/", headers=auth_header, json={
        "title": "Sweep", "destination": "Goa",
        "start_date": today.isoformat(), "end_date": (today + timedelta(days=2)).isoformat(),
    })
    assert response.status_code == 201, response.text
    trip = response.json()
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip["trip_code"]}).status_code == 200
    return trip


@pytest.fixture
def outsider_header(db):
    user = User(name="Outsider", email="sweep-outsider@example.com", password_hash="supabase_managed")
    db.add(user)
    db.commit()
    return bearer_header_for(user)


def test_sweep_covers_the_trip_planner_routes():
    paths = {route.path for _, route in TRIP_ROUTES}
    for feature in ("itinerary", "bookings", "transports", "files", "lists", "collaboration", "costs", "journal"):
        assert any(f"/trips/{{trip_id}}/{feature}" in path for path in paths), feature
    assert len(HOST_ONLY_ROUTES) >= 20


@pytest.mark.parametrize("item", ROUTES, ids=_route_id)
def test_every_api_route_rejects_anonymous_callers(client, item):
    method, route = item
    assert _call(client, method, _url(route, 1), {}).status_code == 401


@pytest.mark.parametrize("item", ROUTES, ids=_route_id)
def test_every_api_route_rejects_forged_tokens(client, item):
    method, route = item
    response = _call(client, method, _url(route, 1), {"Authorization": "Bearer not-a-real-token"})
    assert response.status_code == 401


@pytest.mark.parametrize("item", TRIP_ROUTES, ids=_route_id)
def test_outsiders_never_reach_another_trips_routes(client, host_trip, outsider_header, item):
    method, route = item
    response = _call(client, method, _url(route, host_trip["id"]), outsider_header, route)
    assert response.status_code in {403, 404}, (response.status_code, response.text)
    assert host_trip["trip_code"] not in response.text


@pytest.mark.parametrize("item", HOST_ONLY_ROUTES, ids=_route_id)
def test_members_cannot_use_host_only_planning_writes(client, host_trip, auth_header_second, item):
    method, route = item
    response = _call(client, method, _url(route, host_trip["id"]), auth_header_second)
    assert response.status_code == 403, (response.status_code, response.text)


@pytest.mark.parametrize("item", ADMIN_ROUTES, ids=_route_id)
def test_admin_reports_require_an_admin(client, auth_header, item):
    method, route = item
    assert _call(client, method, _url(route, 1), auth_header).status_code == 403


def test_member_list_query_count_does_not_grow_with_the_group(client, db, auth_header, host_trip):
    """Regression: the roster loaded each member's profile with its own query."""
    from sqlalchemy import event

    from tests.conftest import engine as test_engine

    def roster_queries():
        statements = []
        listener = lambda *args, **kwargs: statements.append(1)  # noqa: E731
        event.listen(test_engine, "before_cursor_execute", listener)
        try:
            assert client.get(f"/trips/{host_trip['id']}/members", headers=auth_header).status_code == 200
        finally:
            event.remove(test_engine, "before_cursor_execute", listener)
        return len(statements)

    small = roster_queries()
    for index in range(6):
        user = User(name=f"Rider {index}", email=f"rider{index}@example.com", password_hash="supabase_managed")
        db.add(user)
        db.commit()
        from app.services.trip_join_rate_limit import reset_trip_join_rate_limit
        reset_trip_join_rate_limit()
        assert client.post("/trips/join", headers=bearer_header_for(user), json={"trip_code": host_trip["trip_code"]}).status_code == 200
    assert roster_queries() == small
