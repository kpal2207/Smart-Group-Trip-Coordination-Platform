from typing import Literal

from pydantic import BaseModel, Field

from app.schemas.routing import RoutePoint


StopCategory = Literal["fuel", "ev", "food", "rest"]


class SmartStopsRequest(RoutePoint):
    category: StopCategory | None = None


class SmartStop(RoutePoint):
    id: str
    name: str = Field(min_length=1, max_length=200)
    category: StopCategory
    distance_m: int = Field(ge=0)


class SmartStopsResponse(BaseModel):
    source: Literal["overpass", "cache", "unavailable"]
    radius_m: int
    stops: list[SmartStop]
