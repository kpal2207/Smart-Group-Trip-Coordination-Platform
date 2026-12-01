import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import AnyHttpUrl

from app.services import smart_stops
from tests.test_trip import _create_trip


ORIGIN = {"latitude": 22.3, "longitude": 73.2}


@pytest.fixture
def trip_url(client, auth_header):
    response = _create_trip(client, auth_header)
    assert response.status_code == 201
    return f"/trips/{response.json()['id']}"


def mock_overpass(monkeypatch, payload, status=200):
    response = httpx.Response(status, json=payload, request=httpx.Request("POST", str(smart_stops.settings.OVERPASS_API_URL)))
    upstream = AsyncMock(return_value=response)
    monkeypatch.setattr(httpx.AsyncClient, "post", upstream)
    return upstream


def test_smart_stops_ranks_categories_and_supports_meeting_point_selection(
    client, auth_header, trip_url, monkeypatch
):
    ev = {"type": "node", "id": 1, "lat": 22.302, "lon": 73.2,
          "tags": {"amenity": "charging_station", "name": "Central EV"}}
    upstream = mock_overpass(monkeypatch, {"elements": [
        {"type": "way", "id": 1, "center": {"lat": 22.304, "lon": 73.2},
         "tags": {"highway": "rest_area"}},
        {"type": "node", "id": 2, "lat": 22.301, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "relation", "id": 3, "center": {"lat": 22.303, "lon": 73.2},
         "tags": {"amenity": "cafe"}},
        ev, ev, None,
        {"type": "node", "id": 4, "lat": 100, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "node", "id": 5, "lat": 23, "lon": 73.2, "tags": {"amenity": "fuel"}},
    ]})

    response = client.post(f"{trip_url}/smart-stops", json=ORIGIN, headers=auth_header)

    assert response.status_code == 200
    data = response.json()
    assert data["source"] == "overpass"
    assert data["radius_m"] == 5000
    stops = data["stops"]
    assert [stop["category"] for stop in stops] == ["fuel", "ev", "food", "rest"]
    assert [stop["distance_m"] for stop in stops] == [111, 222, 334, 445]
    upstream.assert_awaited_once()
    assert "around:5000,22.3,73.2" in upstream.call_args.kwargs["data"]["data"]

    selected = stops[1]
    updated = client.patch(f"{trip_url}/meeting-point", headers=auth_header, json={
        "meeting_point_name": selected["name"],
        "meeting_point_lat": selected["latitude"],
        "meeting_point_lng": selected["longitude"],
    })
    assert updated.status_code == 200
    assert updated.json()["meeting_point_name"] == "Central EV"
    assert updated.json()["meeting_point_lat"] == 22.302


@pytest.mark.parametrize(("status", "payload", "source"), [
    (200, {"elements": []}, "overpass"),
    (429, {}, "unavailable"),
    (200, {"remark": "runtime error", "elements": []}, "unavailable"),
    (200, [], "unavailable"),
])
def test_smart_stops_handles_empty_and_unavailable_results(
    client, auth_header, trip_url, monkeypatch, status, payload, source
):
    mock_overpass(monkeypatch, payload, status)
    response = client.post(f"{trip_url}/smart-stops", json=ORIGIN, headers=auth_header)
    assert response.status_code == 200
    assert response.json() == {"source": source, "radius_m": 5000, "stops": []}


def test_smart_stops_returns_fallback_when_deadline_expires(client, auth_header, trip_url, monkeypatch):
    async def slow_post(*args, **kwargs):
        await asyncio.sleep(10)

    monkeypatch.setattr(httpx.AsyncClient, "post", slow_post)
    monkeypatch.setattr(smart_stops, "OVERPASS_TIMEOUT_SECONDS", 0.01)
    response = client.post(f"{trip_url}/smart-stops", json=ORIGIN, headers=auth_header)
    assert response.status_code == 200
    assert response.json()["source"] == "unavailable"


def test_smart_stops_rejects_outsiders_and_invalid_coordinates(
    client, auth_header, auth_header_second, trip_url, monkeypatch
):
    upstream = mock_overpass(monkeypatch, {"elements": []})
    url = f"{trip_url}/smart-stops"
    assert client.post(url, json=ORIGIN).status_code == 401
    assert client.post(url, json=ORIGIN, headers=auth_header_second).status_code == 404
    assert client.post(url, json={**ORIGIN, "latitude": 91}, headers=auth_header).status_code == 422
    upstream.assert_not_awaited()


def test_smart_stops_uses_configured_endpoint(client, auth_header, trip_url, monkeypatch):
    endpoint = "https://overpass.example/api/interpreter"
    monkeypatch.setattr(smart_stops.settings, "OVERPASS_API_URL", AnyHttpUrl(endpoint))
    upstream = mock_overpass(monkeypatch, {"elements": []})

    response = client.post(f"{trip_url}/smart-stops", json=ORIGIN, headers=auth_header)

    assert response.status_code == 200
    assert response.json()["source"] == "overpass"
    assert upstream.call_args.args[0] == endpoint
