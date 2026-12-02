from datetime import datetime, timezone
from typing import Annotated, Literal, Self
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from pydantic import BaseModel, ConfigDict, NaiveDatetime, StringConstraints, model_validator


RequiredText = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
PlaceText = Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)]
ZoneName = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


def _unambiguous_instant(local: datetime, zone_name: str, label: str) -> datetime:
    try:
        zone = ZoneInfo(zone_name)
    except (ZoneInfoNotFoundError, ValueError):
        raise ValueError(f"{label} time zone must be an IANA name, such as Asia/Kolkata.") from None
    candidates = {local.replace(tzinfo=zone, fold=fold).astimezone(timezone.utc) for fold in (0, 1)}
    valid = {instant for instant in candidates if instant.astimezone(zone).replace(tzinfo=None) == local}
    if len(valid) != 1:
        raise ValueError(f"{label} local time is missing or ambiguous because of a time-zone change.")
    return valid.pop()


class TransportInput(BaseModel):
    title: RequiredText
    category: Literal["flight", "train", "ferry", "other"]
    departure: NaiveDatetime
    departure_zone: ZoneName
    departure_place: PlaceText | None = None
    arrival: NaiveDatetime
    arrival_zone: ZoneName
    arrival_place: PlaceText | None = None

    @model_validator(mode="after")
    def validate_journey(self) -> Self:
        departure = _unambiguous_instant(self.departure, self.departure_zone, "Departure")
        arrival = _unambiguous_instant(self.arrival, self.arrival_zone, "Arrival")
        if arrival <= departure:
            raise ValueError("Arrival must be after departure when compared across time zones.")
        return self


class TransportResponse(TransportInput):
    model_config = ConfigDict(from_attributes=True)

    id: int
