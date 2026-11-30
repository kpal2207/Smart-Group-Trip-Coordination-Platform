import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest

from app.services import routing
from tests.test_trip import _create_trip


ROUTE_REQUEST = {
    "origin": {"latitude": 52.517037, "longitude": 13.38886},
    "destination": {"latitude": 52.529407, "longitude": 13.397634},
}
DIRECT_LINE = [[13.38886, 52.517037], [13.397634, 52.529407]]


@pytest.fixture
def route_url(client, auth_header):
    response = _create_trip(client, auth_header)
    assert response.status_code == 201
    return f"/trips/{response.json()['id']}/route"


def test_trip_route_returns_osrm_geometry(client, auth_header, route_url, monkeypatch):
    geometry = {"type": "LineString", "coordinates": [DIRECT_LINE[0], [13.39, 52.52], DIRECT_LINE[1]]}
    upstream = httpx.Response(
        200,
        request=httpx.Request("GET", "https://osrm.example"),
        json={"code": "Ok", "routes": [{"geometry": geometry, "distance": 2200, "duration": 415}]},
    )
    request_route = AsyncMock(return_value=upstream)
    monkeypatch.setattr(httpx.AsyncClient, "get", request_route)

    response = client.post(route_url, json=ROUTE_REQUEST, headers=auth_header)

    assert response.status_code == 200
    assert response.json() == {
        "source": "osrm",
        "geometry": geometry,
        "distance_m": 2200,
        "duration_s": 415,
    }
    request_route.assert_awaited_once()
    assert request_route.call_args.args[0].endswith(
        "/route/v1/driving/13.38886,52.517037;13.397634,52.529407"
    )
    assert request_route.call_args.kwargs["params"] == {"overview": "full", "geometries": "geojson"}


def test_trip_route_times_out_to_straight_line(client, auth_header, route_url, monkeypatch):
    async def slow_request(*args, **kwargs):
        await asyncio.sleep(10)

    monkeypatch.setattr(httpx.AsyncClient, "get", slow_request)
    monkeypatch.setattr(routing, "OSRM_TIMEOUT_SECONDS", 0.01)

    response = client.post(route_url, json=ROUTE_REQUEST, headers=auth_header)

    assert response.status_code == 200
    assert response.json() == {
        "source": "straight_line",
        "geometry": {"type": "LineString", "coordinates": DIRECT_LINE},
        "distance_m": None,
        "duration_s": None,
    }


def test_trip_route_catches_a_distinct_asyncio_timeout(client, auth_header, route_url, monkeypatch):
    # On Python 3.10, asyncio.TimeoutError is distinct from builtins.TimeoutError.
    class LegacyAsyncioTimeoutError(Exception):
        pass

    monkeypatch.setattr(asyncio, "TimeoutError", LegacyAsyncioTimeoutError)
    monkeypatch.setattr(
        httpx.AsyncClient, "get", AsyncMock(side_effect=LegacyAsyncioTimeoutError)
    )

    response = client.post(route_url, json=ROUTE_REQUEST, headers=auth_header)

    assert response.status_code == 200
    assert response.json()["source"] == "straight_line"
    assert response.json()["geometry"]["coordinates"] == DIRECT_LINE


@pytest.mark.parametrize(("status_code", "payload"), [
    (400, {"code": "NoRoute"}),
    (503, {"message": "Unavailable"}),
    (200, {"code": "Ok", "routes": [{"geometry": {"type": "LineString", "coordinates": [[0, 95]]}}]}),
])
def test_trip_route_handles_unusable_upstream_responses(
    client, auth_header, route_url, monkeypatch, status_code, payload
):
    upstream = httpx.Response(
        status_code, request=httpx.Request("GET", "https://osrm.example"), json=payload
    )
    monkeypatch.setattr(httpx.AsyncClient, "get", AsyncMock(return_value=upstream))

    response = client.post(route_url, json=ROUTE_REQUEST, headers=auth_header)

    assert response.status_code == 200
    assert response.json()["source"] == "straight_line"
    assert response.json()["geometry"]["coordinates"] == DIRECT_LINE


def test_trip_route_rejects_outsiders_and_invalid_coordinates(
    client, auth_header, auth_header_second, route_url, monkeypatch
):
    request_route = AsyncMock()
    monkeypatch.setattr(httpx.AsyncClient, "get", request_route)
    invalid = {**ROUTE_REQUEST, "origin": {"latitude": 91, "longitude": 0}}

    assert client.post(route_url, json=ROUTE_REQUEST).status_code == 401
    assert client.post(route_url, json=ROUTE_REQUEST, headers=auth_header_second).status_code == 404
    assert client.post(route_url, json=invalid, headers=auth_header).status_code == 422
    request_route.assert_not_awaited()
