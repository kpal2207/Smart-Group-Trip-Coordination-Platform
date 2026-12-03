"""Request and response schemas for the shared trip plan."""

from datetime import date, time
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, Field, PositiveInt, StringConstraints, field_validator, model_validator


class ItineraryStopInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    stop_date: date
    local_time: time | None = None
    location: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    notes: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None = None
    kind: Literal["stop", "activity"] = "stop"
    route_details: Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000)] | None = None
    # Optional map pin. Both or neither; (0, 0) is treated as "not set" by the
    # route and next-stop code, so it is rejected here. On update, omitting
    # both keeps the stop's existing pin (older clients never send them).
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @field_validator("local_time")
    @classmethod
    def validate_local_time(cls, value: time | None) -> time | None:
        if value is not None and (value.tzinfo is not None or value.second or value.microsecond):
            raise ValueError("Use a local time in HH:MM format without a time zone.")
        return value

    @field_validator("location", "notes", "route_details")
    @classmethod
    def omit_empty_text(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def validate_activity_time(self) -> Self:
        if self.kind == "activity" and self.local_time is None:
            raise ValueError("Choose a local start time for the activity.")
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Enter both latitude and longitude, or leave both empty.")
        if self.latitude == 0 and self.longitude == 0:
            raise ValueError("Choose a real location on the map.")
        return self

    @property
    def sets_coordinates(self) -> bool:
        return "latitude" in self.model_fields_set or "longitude" in self.model_fields_set


class ItineraryStopResponse(ItineraryStopInput):
    model_config = ConfigDict(from_attributes=True)

    id: int
    position: int
    saved_place_id: int | None
    latitude: float | None
    longitude: float | None


class ItineraryDayOrder(BaseModel):
    stop_ids: list[PositiveInt]


class SavedPlaceInput(BaseModel):
    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    location: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] | None = None
    category: Literal["fuel", "ev", "food", "rest", "lodging", "sight", "other"] = "other"
    latitude: float | None = Field(default=None, ge=-90, le=90)
    longitude: float | None = Field(default=None, ge=-180, le=180)

    @model_validator(mode="after")
    def validate_coordinates(self) -> Self:
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Enter both latitude and longitude, or leave both empty.")
        return self


class SavedPlaceResponse(SavedPlaceInput):
    model_config = ConfigDict(from_attributes=True)

    id: int


class ScheduleSavedPlace(BaseModel):
    stop_date: date


class ItinerarySnapshot(BaseModel):
    stops: list[ItineraryStopResponse]
    next_stop_id: int | None
