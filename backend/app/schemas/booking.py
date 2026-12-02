from datetime import date, time
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, PositiveInt, StringConstraints, field_validator, model_validator

from app.schemas.itinerary import ItineraryStopInput


class BookingInput(BaseModel):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    category: Literal["lodging", "parking", "activity"]
    status: Literal["planned", "confirmed", "cancelled"] = "planned"
    start_date: date
    end_date: date | None = None
    local_time: time | None = None
    confirmation: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None
    stop_id: PositiveInt | None = None

    @field_validator("local_time")
    @classmethod
    def validate_time(cls, value: time | None) -> time | None:
        return ItineraryStopInput.validate_local_time(value)

    @model_validator(mode="after")
    def validate_dates(self) -> Self:
        if self.end_date is not None and self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        return self


class BookingResponse(BookingInput):
    model_config = ConfigDict(from_attributes=True)

    id: int
