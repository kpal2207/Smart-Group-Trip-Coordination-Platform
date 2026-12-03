from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]


class RecordData(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Place(RecordData):
    kind: Literal["place"]
    name: Title
    collection: Title
    location: str = Field(default="", max_length=240)
    status: Literal["idea", "planned", "visited"] = "idea"
    latitude: float | None = Field(default=None, ge=-90, le=90, allow_inf_nan=False)
    longitude: float | None = Field(default=None, ge=-180, le=180, allow_inf_nan=False)

    @model_validator(mode="after")
    def validate_coordinates(self):
        if (self.latitude is None) != (self.longitude is None):
            raise ValueError("Enter both coordinates or leave both blank.")
        return self


class Leave(RecordData):
    kind: Literal["leave"]
    name: Title
    start_date: date
    end_date: date
    category: Literal["vacation", "half_day", "holiday", "flex"] = "vacation"

    @model_validator(mode="after")
    def validate_range(self):
        if not 1900 <= self.start_date.year <= self.end_date.year <= 2200 or not 0 <= (self.end_date - self.start_date).days <= 365:
            raise ValueError("Choose a valid range of up to 366 days.")
        if self.category == "half_day" and self.start_date != self.end_date:
            raise ValueError("A half day must be on one date.")
        return self


class Allowance(RecordData):
    kind: Literal["allowance"]
    year: int = Field(ge=1900, le=2200)
    days: float = Field(ge=0, le=366, multiple_of=0.5)


class JourneyEntry(RecordData):
    date: date
    title: Title
    story: str = Field(default="", max_length=4000)


class Journey(RecordData):
    kind: Literal["journey"]
    title: Title
    summary: str = Field(default="", max_length=300)
    trip_ids: list[Annotated[int, Field(gt=0)]] = Field(default_factory=list, max_length=20)
    entries: list[JourneyEntry] = Field(default_factory=list, max_length=100)
    status: Literal["draft", "complete"] = "draft"


TravelData = Annotated[Place | Leave | Allowance | Journey, Field(discriminator="kind")]


class TravelRecordResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    data: TravelData


class AtlasStop(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    trip_id: int
    title: str
    latitude: float
    longitude: float
