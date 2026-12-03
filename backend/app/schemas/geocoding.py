from pydantic import BaseModel, Field


class GeocodeResult(BaseModel):
    name: str
    address: str
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)


class GeocodeSearchResponse(BaseModel):
    results: list[GeocodeResult]
    # False when the geocoding service could not be reached; the picker then
    # tells the user to drop a pin on the map instead.
    available: bool


class ReverseGeocodeResponse(BaseModel):
    result: GeocodeResult | None
    available: bool
