"""Map location picker: authenticated, rate-limited, failure-tolerant geocoding proxy."""

import httpx
import pytest

from app.services import geocoding


@pytest.fixture(autouse=True)
def fresh_geocoder(monkeypatch):
    geocoding.reset_geocoder_state()
    monkeypatch.setattr(geocoding, "MIN_INTERVAL_SECONDS", 0)
    yield
    geocoding.reset_geocoder_state()


def _respond(monkeypatch, payload, calls=None, status=200):
    async def fake_get(self, url, params=None):
        if calls is not None:
            calls.append((url, params, self.headers.get("user-agent")))
        return httpx.Response(status, json=payload, request=httpx.Request("GET", url))
    monkeypatch.setattr(httpx.AsyncClient, "get", fake_get)


def test_search_requires_authentication(client):
    assert client.get("/geocode/search", params={"q": "Panaji"}).status_code == 401


def test_search_returns_normalised_places_and_caches(client, auth_header, monkeypatch):
    calls = []
    _respond(monkeypatch, [
        {"lat": "15.4909", "lon": "73.8278", "display_name": "Panaji, North Goa, Goa, India", "name": "Panaji"},
        {"lat": "999", "lon": "0", "display_name": "Broken"},
        {"lon": "1", "display_name": "Missing latitude"},
    ], calls)
    res = client.get("/geocode/search", params={"q": "  Panaji  "}, headers=auth_header)
    assert res.status_code == 200
    body = res.json()
    assert body["available"] is True
    assert body["results"] == [{"name": "Panaji", "address": "Panaji, North Goa, Goa, India",
                                "latitude": 15.4909, "longitude": 73.8278}]
    assert calls[0][1]["q"] == "panaji"
    assert "ConvoySync" in calls[0][2] and "@" not in calls[0][2]

    client.get("/geocode/search", params={"q": "panaji"}, headers=auth_header)
    assert len(calls) == 1, "repeat searches are served from the cache"


def test_search_upstream_failure_degrades_gracefully(client, auth_header, monkeypatch):
    _respond(monkeypatch, {"error": "busy"}, status=503)
    res = client.get("/geocode/search", params={"q": "Panaji"}, headers=auth_header)
    assert res.status_code == 200
    assert res.json() == {"results": [], "available": False}


def test_search_validates_input(client, auth_header):
    assert client.get("/geocode/search", params={"q": " "}, headers=auth_header).status_code == 422
    assert client.get("/geocode/search", params={"q": "x" * 201}, headers=auth_header).status_code == 422


def test_reverse_geocode_names_a_dropped_pin(client, auth_header, monkeypatch):
    _respond(monkeypatch, {"lat": "15.5", "lon": "73.8", "display_name": "Miramar Beach, Panaji, Goa", "name": ""})
    res = client.get("/geocode/reverse", params={"lat": 15.5, "lng": 73.8}, headers=auth_header)
    assert res.status_code == 200
    assert res.json()["result"]["name"] == "Miramar Beach"
    assert client.get("/geocode/reverse", params={"lat": 91, "lng": 0}, headers=auth_header).status_code == 422


def test_reverse_geocode_open_sea_has_no_place(client, auth_header, monkeypatch):
    _respond(monkeypatch, {"error": "Unable to geocode"})
    res = client.get("/geocode/reverse", params={"lat": 0.5, "lng": -30}, headers=auth_header)
    assert res.json() == {"result": None, "available": True}


def test_place_search_is_rate_limited(client, auth_header, monkeypatch):
    _respond(monkeypatch, [])
    statuses = [client.get("/geocode/search", params={"q": f"place {i}"}, headers=auth_header).status_code
                for i in range(31)]
    assert statuses[:30] == [200] * 30
    assert statuses[30] == 429
