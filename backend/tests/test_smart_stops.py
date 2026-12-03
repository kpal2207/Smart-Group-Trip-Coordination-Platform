import asyncio
from unittest.mock import AsyncMock

import httpx
import pytest
from pydantic import AnyHttpUrl

from app.services import smart_stops
from tests.test_trip import _create_trip


ORIGIN = {"latitude": 22.3, "longitude": 73.2}


@pytest.fixture(autouse=True)
def reset_smart_stops_cache():
    smart_stops.clear_smart_stops_cache()
    yield
    smart_stops.clear_smart_stops_cache()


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
        {"type": "node", "id": 6, "lat": 22.33, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "node", "id": 4, "lat": 100, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "node", "id": 5, "lat": 23, "lon": 73.2, "tags": {"amenity": "fuel"}},
    ]})

    response = client.post(f"{trip_url}/smart-stops", json=ORIGIN, headers=auth_header)

    assert response.status_code == 200
    data = response.json()
    assert data["source"] == "overpass"
    assert data["radius_m"] == 5000
    stops = data["stops"]
    assert [stop["category"] for stop in stops] == ["fuel", "ev", "food", "rest", "fuel"]
    assert [stop["distance_m"] for stop in stops] == [111, 222, 334, 445, 3336]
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


def test_smart_stops_filters_by_selected_category(client, auth_header, trip_url, monkeypatch):
    upstream = mock_overpass(monkeypatch, {"elements": [
        {"type": "node", "id": 10, "lat": 22.301, "lon": 73.2, "tags": {"amenity": "fuel", "name": "Highway Fuel"}},
        {"type": "node", "id": 11, "lat": 22.302, "lon": 73.2, "tags": {"amenity": "cafe", "name": "Corner Cafe"}},
    ]})

    response = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "fuel"}, headers=auth_header)

    assert response.status_code == 200
    data = response.json()
    assert data["source"] == "overpass"
    assert data["radius_m"] == 2000
    assert [stop["name"] for stop in data["stops"]] == ["Highway Fuel"]
    query = upstream.call_args.kwargs["data"]["data"]
    assert 'nwr["amenity"="fuel"]' in query
    assert 'nwr["amenity"="cafe"]' not in query

    invalid = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "lodging"}, headers=auth_header)
    assert invalid.status_code == 422


def test_smart_stops_expands_to_5km_only_when_2km_succeeds_empty(client, auth_header, trip_url, monkeypatch):
    far_fuel = {"type": "node", "id": 20, "lat": 22.33, "lon": 73.2, "tags": {"amenity": "fuel", "name": "Ring Road Fuel"}}
    req = httpx.Request("POST", str(smart_stops.settings.OVERPASS_API_URL))
    upstream = AsyncMock(side_effect=[
        httpx.Response(200, json={"elements": []}, request=req),
        httpx.Response(200, json={"elements": [far_fuel]}, request=req),
    ])
    monkeypatch.setattr(httpx.AsyncClient, "post", upstream)

    response = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "fuel"}, headers=auth_header)

    assert response.status_code == 200
    data = response.json()
    assert data["source"] == "overpass"
    assert data["radius_m"] == 5000
    assert [stop["name"] for stop in data["stops"]] == ["Ring Road Fuel"]
    assert upstream.await_count == 2
    assert "around:2000,22.3,73.2" in upstream.await_args_list[0].kwargs["data"]["data"]
    assert "around:5000,22.3,73.2" in upstream.await_args_list[1].kwargs["data"]["data"]


def test_smart_stops_does_not_expand_after_2km_provider_failure(client, auth_header, trip_url, monkeypatch):
    upstream = mock_overpass(monkeypatch, {}, status=429)

    response = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "fuel"}, headers=auth_header)

    assert response.status_code == 200
    assert response.json()["source"] == "unavailable"
    upstream.assert_awaited_once()


def test_smart_stops_falls_back_to_recent_cache_on_provider_failure(client, auth_header, trip_url, monkeypatch):
    req = httpx.Request("POST", str(smart_stops.settings.OVERPASS_API_URL))
    fuel_stop = {"type": "node", "id": 30, "lat": 22.301, "lon": 73.2, "tags": {"amenity": "fuel", "name": "Vadodara Fuel"}}
    upstream = AsyncMock(side_effect=[
        httpx.Response(200, json={"elements": [fuel_stop]}, request=req),
        httpx.Response(503, json={}, request=req),
        httpx.Response(503, json={}, request=req),
    ])
    monkeypatch.setattr(httpx.AsyncClient, "post", upstream)

    first = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "fuel"}, headers=auth_header)
    assert first.status_code == 200
    assert first.json()["source"] == "overpass"

    fallback = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "fuel"}, headers=auth_header)
    assert fallback.status_code == 200
    assert fallback.json()["source"] == "cache"
    assert fallback.json()["radius_m"] == 2000
    assert [stop["name"] for stop in fallback.json()["stops"]] == ["Vadodara Fuel"]

    other_category = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "ev"}, headers=auth_header)
    assert other_category.status_code == 200
    assert other_category.json()["source"] == "unavailable"
    assert other_category.json()["stops"] == []


def test_cached_stops_use_the_current_origin(client, auth_header, trip_url, monkeypatch):
    first_origin = {**ORIGIN, "latitude": 22.3049, "category": "fuel"}
    second_origin = {**ORIGIN, "latitude": 22.2951, "category": "fuel"}
    mock_overpass(monkeypatch, {"elements": [
        {"type": "node", "id": 1, "lat": 22.305, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "node", "id": 2, "lat": 22.296, "lon": 73.2, "tags": {"amenity": "fuel"}},
        {"type": "node", "id": 3, "lat": 22.3224, "lon": 73.2, "tags": {"amenity": "fuel"}},
    ]})
    url = f"{trip_url}/smart-stops"
    fresh = client.post(url, json=first_origin, headers=auth_header).json()
    assert [stop["id"] for stop in fresh["stops"]] == ["node/1", "node/2", "node/3"]

    mock_overpass(monkeypatch, {}, status=503)
    cached = client.post(url, json=second_origin, headers=auth_header).json()
    assert cached["source"] == "cache"
    assert cached["radius_m"] == 2000
    assert [(stop["id"], stop["distance_m"]) for stop in cached["stops"]] == [
        ("node/2", 100), ("node/1", 1101),
    ]


def test_smart_stops_cache_is_bounded_and_ignores_empty_searches(client, auth_header, trip_url, monkeypatch):
    monkeypatch.setattr(smart_stops, "CACHE_MAX_ENTRIES", 2)
    req = httpx.Request("POST", str(smart_stops.settings.OVERPASS_API_URL))

    # Empty search succeeds as overpass, then failure returns unavailable (not cached empty).
    empty_upstream = AsyncMock(side_effect=[
        httpx.Response(200, json={"elements": []}, request=req),
        httpx.Response(200, json={"elements": []}, request=req),
        httpx.Response(503, json={}, request=req),
    ])
    monkeypatch.setattr(httpx.AsyncClient, "post", empty_upstream)
    empty_res = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "rest"}, headers=auth_header)
    assert empty_res.json() == {"source": "overpass", "radius_m": 5000, "stops": []}
    fail_res = client.post(f"{trip_url}/smart-stops", json={**ORIGIN, "category": "rest"}, headers=auth_header)
    assert fail_res.json()["source"] == "unavailable"

    # Evict oldest entry when exceeding CACHE_MAX_ENTRIES=2.
    for idx, lat in enumerate((22.1, 22.2, 22.3), start=1):
        mock_overpass(monkeypatch, {"elements": [
            {"type": "node", "id": idx, "lat": lat + 0.001, "lon": 73.2, "tags": {"amenity": "fuel"}}
        ]})
        res = client.post(f"{trip_url}/smart-stops", json={"latitude": lat, "longitude": 73.2, "category": "fuel"}, headers=auth_header)
        assert res.json()["source"] == "overpass"

    mock_overpass(monkeypatch, {}, status=503)
    evicted = client.post(f"{trip_url}/smart-stops", json={"latitude": 22.1, "longitude": 73.2, "category": "fuel"}, headers=auth_header)
    kept = client.post(f"{trip_url}/smart-stops", json={"latitude": 22.3, "longitude": 73.2, "category": "fuel"}, headers=auth_header)
    assert evicted.json()["source"] == "unavailable"
    assert kept.json()["source"] == "cache"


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


def test_smart_stops_rate_limit_is_per_user_and_skips_overpass_after_limit(
    client, auth_header, auth_header_second, trip_url, monkeypatch,
):
    upstream = mock_overpass(monkeypatch, {"elements": []})
    url = f"{trip_url}/smart-stops"
    trip_code = client.get(trip_url, headers=auth_header).json()["trip_code"]
    assert client.post("/trips/join", headers=auth_header_second, json={"trip_code": trip_code}).status_code == 200

    for _ in range(10):
        assert client.post(url, headers=auth_header, json=ORIGIN).status_code == 200
    exhausted = client.post(url, headers=auth_header, json=ORIGIN)
    assert exhausted.status_code == 429
    assert int(exhausted.headers["Retry-After"]) > 0
    assert upstream.await_count == 10

    assert client.post(url, headers=auth_header_second, json=ORIGIN).status_code == 200
    assert upstream.await_count == 11
