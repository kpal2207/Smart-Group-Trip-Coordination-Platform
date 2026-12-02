"""Find nearby stops using OpenStreetMap data from Overpass."""

import asyncio
import logging
from collections import OrderedDict
from math import asin, cos, radians, sin, sqrt
import time

import httpx
from pydantic import ValidationError

from app.config import settings
from app.schemas.routing import RoutePoint
from app.schemas.smart_stops import SmartStop, SmartStopsResponse, StopCategory


logger = logging.getLogger(__name__)

OVERPASS_TIMEOUT_SECONDS = 8.0
INITIAL_RADIUS_M = 2000
EXPANDED_RADIUS_M = 5000
MAX_RESULTS_PER_CATEGORY = 8
CACHE_MAX_ENTRIES = 128
CACHE_TTL_SECONDS = 900.0
STOP_TAGS: dict[tuple[str, str], tuple[StopCategory, str]] = {
    ("amenity", "fuel"): ("fuel", "Fuel station"),
    ("amenity", "charging_station"): ("ev", "EV charging station"),
    ("amenity", "restaurant"): ("food", "Restaurant"),
    ("amenity", "fast_food"): ("food", "Fast food"),
    ("amenity", "cafe"): ("food", "Café"),
    ("highway", "rest_area"): ("rest", "Rest area"),
    ("highway", "services"): ("rest", "Motorway services"),
}

_STOP_CACHE: OrderedDict[tuple[float, float, StopCategory | None], tuple[float, SmartStopsResponse]] = OrderedDict()


def clear_smart_stops_cache() -> None:
    """Clear cached smart stop responses."""
    _STOP_CACHE.clear()


def _cache_key(origin: RoutePoint, category: StopCategory | None) -> tuple[float, float, StopCategory | None]:
    return (round(origin.latitude, 2), round(origin.longitude, 2), category)


def _get_cached_stops(origin: RoutePoint, category: StopCategory | None) -> SmartStopsResponse | None:
    key = _cache_key(origin, category)
    entry = _STOP_CACHE.get(key)
    if entry is None:
        return None
    expires_at, cached = entry
    if time.monotonic() > expires_at:
        _STOP_CACHE.pop(key, None)
        return None
    _STOP_CACHE.move_to_end(key)
    stops = []
    for stop in cached.stops:
        distance = _distance_m(origin, stop)
        if distance <= cached.radius_m:
            stops.append(stop.model_copy(update={"distance_m": distance}))
    if not stops:
        return None
    stops.sort(key=lambda stop: (stop.distance_m, stop.id))
    return SmartStopsResponse(source="cache", radius_m=cached.radius_m, stops=stops)


def _store_cached_stops(origin: RoutePoint, category: StopCategory | None, response: SmartStopsResponse) -> None:
    if not response.stops:
        return
    key = _cache_key(origin, category)
    _STOP_CACHE[key] = (time.monotonic() + CACHE_TTL_SECONDS, response)
    _STOP_CACHE.move_to_end(key)
    while len(_STOP_CACHE) > CACHE_MAX_ENTRIES:
        _STOP_CACHE.popitem(last=False)


def _distance_m(origin: RoutePoint, stop: RoutePoint) -> int:
    lat1, lat2 = radians(origin.latitude), radians(stop.latitude)
    delta_lng = radians(stop.longitude - origin.longitude)
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin(delta_lng / 2) ** 2
    return round(2 * 6_371_000 * asin(sqrt(min(1, a))))


def _tags_for_category(category: StopCategory | None) -> dict[tuple[str, str], tuple[StopCategory, str]]:
    if category is None:
        return STOP_TAGS
    return {key: value for key, value in STOP_TAGS.items() if value[0] == category}


def _rank_stops(
    elements: list,
    origin: RoutePoint,
    radius_m: int,
    category_filter: StopCategory | None = None,
) -> list[SmartStop]:
    stops = {}
    for element in elements:
        if not isinstance(element, dict) or not isinstance(element.get("tags"), dict):
            continue
        kind, osm_id = element.get("type"), element.get("id")
        if kind not in ("node", "way", "relation") or type(osm_id) is not int or osm_id <= 0:
            continue
        tags = element["tags"]
        match = next((value for (key, tag), value in STOP_TAGS.items() if tags.get(key) == tag), None)
        coordinates = element if kind == "node" else element.get("center")
        if match is None or not isinstance(coordinates, dict):
            continue
        category, default_name = match
        if category_filter is not None and category != category_filter:
            continue
        try:
            point = RoutePoint(latitude=coordinates.get("lat"), longitude=coordinates.get("lon"))
        except ValidationError:
            continue
        distance = _distance_m(origin, point)
        if distance > radius_m:
            continue
        name = tags.get("name")
        stop_id = f"{kind}/{osm_id}"
        stops[stop_id] = SmartStop(
            id=stop_id,
            name=(name.strip()[:200] if isinstance(name, str) else "") or default_name,
            category=category,
            distance_m=distance,
            **point.model_dump(),
        )

    ranked = []
    category_counts: dict[str, int] = {}
    for stop in sorted(stops.values(), key=lambda stop: (stop.distance_m, stop.id)):
        count = category_counts.get(stop.category, 0)
        if count < MAX_RESULTS_PER_CATEGORY:
            ranked.append(stop)
            category_counts[stop.category] = count + 1
    return ranked


async def _query_overpass(
    client: httpx.AsyncClient,
    origin: RoutePoint,
    radius_m: int,
    tags: dict[tuple[str, str], tuple[StopCategory, str]],
    remaining_seconds: float,
) -> list | None:
    if remaining_seconds <= 0:
        return None
    ql_timeout = max(1, min(5, int(remaining_seconds)))
    around = f"around:{radius_m},{origin.latitude},{origin.longitude}"
    selectors = "".join(f'nwr["{key}"="{tag}"]({around});' for key, tag in tags)
    query = f"[out:json][timeout:{ql_timeout}];({selectors});out center;"
    try:
        response = await asyncio.wait_for(
            client.post(str(settings.OVERPASS_API_URL), data={"data": query}, timeout=remaining_seconds),
            timeout=remaining_seconds,
        )
        response.raise_for_status()
        payload = response.json()
    except httpx.HTTPStatusError as exc:
        logger.warning("Smart Stops provider returned HTTP %s", exc.response.status_code)
        return None
    except (asyncio.TimeoutError, httpx.HTTPError, ValueError) as exc:
        logger.warning("Smart Stops provider request failed (%s)", type(exc).__name__)
        return None

    if not isinstance(payload, dict) or payload.get("remark") or not isinstance(payload.get("elements"), list):
        logger.warning("Smart Stops provider returned an incomplete or invalid result")
        return None
    return payload["elements"]


async def find_smart_stops(origin: RoutePoint, category: StopCategory | None = None) -> SmartStopsResponse:
    """Search a selected category nearby first, or retain the original all-category range."""
    tags = _tags_for_category(category)
    deadline = time.monotonic() + OVERPASS_TIMEOUT_SECONDS
    headers = {
        "Accept": "application/json",
        "User-Agent": "ConvoySync/1.0 (+https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform)",
    }

    radii = (EXPANDED_RADIUS_M,) if category is None else (INITIAL_RADIUS_M, EXPANDED_RADIUS_M)
    async with httpx.AsyncClient(timeout=OVERPASS_TIMEOUT_SECONDS, headers=headers) as client:
        for radius in radii:
            elements = await _query_overpass(client, origin, radius, tags, deadline - time.monotonic())
            if elements is None:
                return _get_cached_stops(origin, category) or SmartStopsResponse(
                    source="unavailable", radius_m=radius, stops=[]
                )
            stops = _rank_stops(elements, origin, radius, category)
            if stops:
                break

    result = SmartStopsResponse(source="overpass", radius_m=radius, stops=stops)
    _store_cached_stops(origin, category, result)
    return result
