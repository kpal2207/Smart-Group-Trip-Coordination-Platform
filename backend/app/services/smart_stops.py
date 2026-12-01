"""Find nearby stops using OpenStreetMap data from Overpass."""

import asyncio
from math import asin, cos, radians, sin, sqrt

import httpx
from pydantic import ValidationError

from app.schemas.routing import RoutePoint
from app.schemas.smart_stops import SmartStop, SmartStopsResponse


OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OVERPASS_TIMEOUT_SECONDS = 8.0
SEARCH_RADIUS_M = 5000
MAX_RESULTS_PER_CATEGORY = 8
STOP_TAGS = {
    ("amenity", "fuel"): ("fuel", "Fuel station"),
    ("amenity", "charging_station"): ("ev", "EV charging station"),
    ("amenity", "restaurant"): ("food", "Restaurant"),
    ("amenity", "fast_food"): ("food", "Fast food"),
    ("amenity", "cafe"): ("food", "Café"),
    ("highway", "rest_area"): ("rest", "Rest area"),
    ("highway", "services"): ("rest", "Motorway services"),
}


def _distance_m(origin: RoutePoint, stop: RoutePoint) -> int:
    lat1, lat2 = radians(origin.latitude), radians(stop.latitude)
    delta_lng = radians(stop.longitude - origin.longitude)
    a = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin(delta_lng / 2) ** 2
    return round(2 * 6_371_000 * asin(sqrt(min(1, a))))


def _rank_stops(elements: list, origin: RoutePoint) -> list[SmartStop]:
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
        try:
            point = RoutePoint(latitude=coordinates.get("lat"), longitude=coordinates.get("lon"))
        except ValidationError:
            continue
        distance = _distance_m(origin, point)
        if distance > SEARCH_RADIUS_M:
            continue
        category, default_name = match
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


async def find_smart_stops(origin: RoutePoint) -> SmartStopsResponse:
    around = f"around:{SEARCH_RADIUS_M},{origin.latitude},{origin.longitude}"
    selectors = "".join(f'nwr["{key}"="{tag}"]({around});' for key, tag in STOP_TAGS)
    query = f"[out:json][timeout:5];({selectors});out center;"
    try:
        async with httpx.AsyncClient(
            timeout=OVERPASS_TIMEOUT_SECONDS,
            headers={
                "Accept": "application/json",
                "User-Agent": "ConvoySync/1.0 (+https://github.com/kpal2207/Smart-Group-Trip-Coordination-Platform)",
            },
        ) as client:
            response = await asyncio.wait_for(
                client.post(OVERPASS_URL, data={"data": query}),
                timeout=OVERPASS_TIMEOUT_SECONDS,
            )
        response.raise_for_status()
        payload = response.json()
    except (asyncio.TimeoutError, httpx.HTTPError, ValueError):
        return SmartStopsResponse(source="unavailable", radius_m=SEARCH_RADIUS_M, stops=[])

    if not isinstance(payload, dict) or payload.get("remark") or not isinstance(payload.get("elements"), list):
        return SmartStopsResponse(source="unavailable", radius_m=SEARCH_RADIUS_M, stops=[])
    return SmartStopsResponse(
        source="overpass",
        radius_m=SEARCH_RADIUS_M,
        stops=_rank_stops(payload["elements"], origin),
    )
