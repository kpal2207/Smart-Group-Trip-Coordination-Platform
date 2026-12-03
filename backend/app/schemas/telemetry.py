"""Pydantic schemas for telemetry requests and convoy location responses."""
from datetime import datetime
from typing import Literal

from pydantic import AwareDatetime, BaseModel, ConfigDict, Field


class TelemetryPingCreate(BaseModel):
    """A member's submitted GPS ping; invalid sensor values return HTTP 422."""

    latitude: float = Field(ge=-90, le=90, description="Latitude in decimal degrees.")
    longitude: float = Field(ge=-180, le=180, description="Longitude in decimal degrees.")
    speed_kmh: float = Field(ge=0, description="Ground speed in kilometres per hour.")
    heading: float | None = Field(default=None, ge=0, le=360, description="Heading clockwise from north.")
    is_ghost_mode: bool = Field(default=False, description="Hide coordinates from other trip members.")
    client_sent_at: AwareDatetime | None = None


class TelemetryPingResponse(BaseModel):
    """Stored ping response; Ghost Mode coordinates are always null."""

    id: int
    trip_id: int
    user_id: int
    latitude: float | None
    longitude: float | None
    speed_kmh: float
    heading: float | None
    is_ghost_mode: bool
    recorded_at: datetime

    model_config = ConfigDict(from_attributes=True)


class ConvoyLocationResponse(BaseModel):
    """Latest member location, including explicit freshness and privacy state."""

    user_id: int
    name: str
    latitude: float | None
    longitude: float | None
    speed_kmh: float | None
    heading: float | None
    is_ghost_mode: bool
    location_status: Literal["fresh", "stale", "unavailable", "hidden"]
    recorded_at: datetime | None

    model_config = ConfigDict(from_attributes=True)
