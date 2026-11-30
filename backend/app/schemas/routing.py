from typing import Annotated, Literal

from pydantic import BaseModel, Field


Latitude = Annotated[float, Field(ge=-90, le=90)]
Longitude = Annotated[float, Field(ge=-180, le=180)]
RouteMetric = Annotated[float, Field(ge=0, allow_inf_nan=False)]


class RoutePoint(BaseModel):
    latitude: Latitude
    longitude: Longitude


class RouteRequest(BaseModel):
    origin: RoutePoint
    destination: RoutePoint


class RouteGeometry(BaseModel):
    type: Literal["LineString"]
    coordinates: list[tuple[Longitude, Latitude]] = Field(
        min_length=2, description="GeoJSON positions in [longitude, latitude] order."
    )


class RouteResponse(BaseModel):
    source: Literal["osrm", "straight_line"]
    geometry: RouteGeometry
    distance_m: RouteMetric | None = None
    duration_s: RouteMetric | None = None
