"""Request and response schemas for manual trip bookings."""

from datetime import date, time
from typing import Annotated, Literal, Self

from pydantic import BaseModel, ConfigDict, StringConstraints, field_validator, model_validator


class BookingInput(BaseModel):
    """Validated payload for creating or updating a trip booking."""

    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    category: Literal["lodging", "parking", "activity"]
    status: Literal["planned", "confirmed", "cancelled"] = "planned"
    start_date: date
    end_date: date | None = None
    local_time: time | None = None
    confirmation: Annotated[str, StringConstraints(strip_whitespace=True, max_length=100)] | None = None

    @field_validator("local_time")
    @classmethod
    def validate_time(cls, value: time | None) -> time | None:
        if value is not None and (value.tzinfo is not None or value.second or value.microsecond):
            raise ValueError("Use a local time in HH:MM format without a time zone.")
        return value

    @field_validator("confirmation")
    @classmethod
    def omit_empty_confirmation(cls, value: str | None) -> str | None:
        return value or None

    @model_validator(mode="after")
    def validate_dates(self) -> Self:
        if self.end_date is not None and self.end_date < self.start_date:
            raise ValueError("The end date must be on or after the start date.")
        return self


class BookingResponse(BookingInput):
    """Serialized trip booking returned by the API."""

    model_config = ConfigDict(from_attributes=True)

    id: int
