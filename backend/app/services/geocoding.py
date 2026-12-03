"""Place search and reverse geocoding for the map location picker.

The backend proxies OpenStreetMap Nominatim (``GEOCODER_BASE_URL``) so that:

* only signed-in users can search, with a per-user rate limit;
* the public service's usage policy holds: one request per second per API
  process, a generic application User-Agent (no user details), and repeated
  searches answered from a small in-memory cache;
* failures degrade to an empty result with ``available=False`` instead of an
  error, because a pin can always be dropped on the map without search.

For heavier production use, point ``GEOCODER_BASE_URL`` at a self-hosted or
commercial Nominatim-compatible endpoint.
"""

from __future__ import annotations

import asyncio
import time
from collections import OrderedDict

import httpx
from pydantic import BaseModel, ValidationError

from app.config import settings
from app.schemas.geocoding import GeocodeResult

GEOCODER_TIMEOUT_SECONDS = 4.0
USER_AGENT = "ConvoySync/1.0 (group trip planner)"
MIN_INTERVAL_SECONDS = 1.0
CACHE_SIZE = 512
CACHE_TTL_SECONDS = 24 * 3600


class _NominatimPlace(BaseModel):
    lat: float
    lon: float
    display_name: str
    name: str | None = None


_cache: OrderedDict[str, tuple[float, list[GeocodeResult]]] = OrderedDict()
_throttle_lock = asyncio.Lock()
_last_request_at = 0.0


def reset_geocoder_state() -> None:
    """Clear the cache and throttle (tests)."""
    global _last_request_at
    _cache.clear()
    _last_request_at = 0.0


def _cache_get(key: str) -> list[GeocodeResult] | None:
    entry = _cache.get(key)
    if entry is None:
        return None
    stored_at, value = entry
    if time.monotonic() - stored_at > CACHE_TTL_SECONDS:
        _cache.pop(key, None)
        return None
    _cache.move_to_end(key)
    return value


def _cache_put(key: str, value: list[GeocodeResult]) -> None:
    _cache[key] = (time.monotonic(), value)
    _cache.move_to_end(key)
    while len(_cache) > CACHE_SIZE:
        _cache.popitem(last=False)


def _to_result(place: _NominatimPlace) -> GeocodeResult | None:
    if not (-90 <= place.lat <= 90 and -180 <= place.lon <= 180):
        return None
    address = place.display_name.strip()[:300]
    name = (place.name or address.split(",")[0]).strip()[:200] or "Selected location"
    return GeocodeResult(name=name, address=address, latitude=round(place.lat, 6), longitude=round(place.lon, 6))


async def _fetch(path: str, params: dict) -> list[dict] | dict | None:
    global _last_request_at
    url = f"{str(settings.GEOCODER_BASE_URL).rstrip('/')}/{path}"
    try:
        async with _throttle_lock:
            wait = MIN_INTERVAL_SECONDS - (time.monotonic() - _last_request_at)
            if wait > 0:
                await asyncio.sleep(wait)
            _last_request_at = time.monotonic()
            async with httpx.AsyncClient(timeout=GEOCODER_TIMEOUT_SECONDS, headers={"User-Agent": USER_AGENT}) as client:
                response = await asyncio.wait_for(client.get(url, params=params), timeout=GEOCODER_TIMEOUT_SECONDS)
        response.raise_for_status()
        return response.json()
    except (asyncio.TimeoutError, httpx.HTTPError, ValueError):
        return None


async def search_places(query: str, *, limit: int = 6) -> tuple[list[GeocodeResult], bool]:
    """Return ``(results, available)`` for a free-text place search."""
    normalized = " ".join(query.split()).lower()
    key = f"search:{limit}:{normalized}"
    cached = _cache_get(key)
    if cached is not None:
        return cached, True
    payload = await _fetch("search", {"q": normalized, "format": "jsonv2", "limit": limit, "addressdetails": 0})
    if not isinstance(payload, list):
        return [], False
    results = []
    for item in payload[:limit]:
        try:
            result = _to_result(_NominatimPlace.model_validate(item))
        except ValidationError:
            continue
        if result:
            results.append(result)
    _cache_put(key, results)
    return results, True


async def reverse_geocode(latitude: float, longitude: float) -> tuple[GeocodeResult | None, bool]:
    """Return ``(place, available)`` for a dropped pin; rounding keeps the cache useful."""
    lat, lng = round(latitude, 5), round(longitude, 5)
    key = f"reverse:{lat},{lng}"
    cached = _cache_get(key)
    if cached is not None:
        return (cached[0] if cached else None), True
    payload = await _fetch("reverse", {"lat": lat, "lon": lng, "format": "jsonv2", "zoom": 17})
    if not isinstance(payload, dict):
        return None, False
    if "error" in payload:
        _cache_put(key, [])
        return None, True
    try:
        result = _to_result(_NominatimPlace.model_validate(payload))
    except ValidationError:
        return None, False
    _cache_put(key, [result] if result else [])
    return result, True
