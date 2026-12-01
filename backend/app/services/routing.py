import asyncio
from typing import Literal

import httpx
from pydantic import BaseModel, Field

from app.config import settings
from app.schemas.routing import RouteGeometry, RouteMetric, RouteRequest, RouteResponse


# Leave time for the API to return its fallback before the frontend times out.
OSRM_TIMEOUT_SECONDS = 2.0


class _OSRMRoute(BaseModel):
    geometry: RouteGeometry
    distance: RouteMetric
    duration: RouteMetric


class _OSRMResult(BaseModel):
    code: Literal["Ok"]
    routes: list[_OSRMRoute] = Field(min_length=1)


async def get_driving_route(request: RouteRequest) -> RouteResponse:
    points = [
        (request.origin.longitude, request.origin.latitude),
        (request.destination.longitude, request.destination.latitude),
    ]
    coordinates = ";".join(f"{longitude},{latitude}" for longitude, latitude in points)
    url = f"{str(settings.OSRM_BASE_URL).rstrip('/')}/route/v1/driving/{coordinates}"

    try:
        async with httpx.AsyncClient(timeout=OSRM_TIMEOUT_SECONDS) as client:
            response = await asyncio.wait_for(
                client.get(url, params={"overview": "full", "geometries": "geojson"}),
                timeout=OSRM_TIMEOUT_SECONDS,
            )
        response.raise_for_status()
        route = _OSRMResult.model_validate_json(response.content).routes[0]
    except (asyncio.TimeoutError, httpx.HTTPError, ValueError):
        # Unavailable or invalid upstream routes use the same map-safe fallback.
        return RouteResponse(
            source="straight_line",
            geometry=RouteGeometry(type="LineString", coordinates=points),
        )

    return RouteResponse(
        source="osrm",
        geometry=route.geometry,
        distance_m=route.distance,
        duration_s=route.duration,
    )
