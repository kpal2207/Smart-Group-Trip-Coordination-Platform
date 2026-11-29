"""Pydantic schemas for SOS Emergency Alerts."""
from datetime import datetime
from pydantic import BaseModel, ConfigDict, field_validator


class SOSCreate(BaseModel):
    """Payload to trigger an SOS alert."""
    latitude: float | None = None
    longitude: float | None = None
    message: str | None = None

    @field_validator("latitude")
    @classmethod
    def validate_latitude(cls, v: float | None) -> float | None:
        if v is not None and not (-90.0 <= v <= 90.0):
            raise ValueError("Latitude must be between -90 and 90 degrees")
        return v

    @field_validator("longitude")
    @classmethod
    def validate_longitude(cls, v: float | None) -> float | None:
        if v is not None and not (-180.0 <= v <= 180.0):
            raise ValueError("Longitude must be between -180 and 180 degrees")
        return v


class SOSResponse(BaseModel):
    """SOS Alert response schema."""
    id: int
    trip_id: int
    user_id: int
    user_name: str | None = None
    user_email: str | None = None
    status: str
    latitude: float | None = None
    longitude: float | None = None
    message: str | None = None
    created_at: datetime
    updated_at: datetime
    resolved_at: datetime | None = None

    model_config = ConfigDict(from_attributes=True)
