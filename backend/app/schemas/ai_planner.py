"""Schemas for AI-generated itinerary drafts. Drafting never mutates trip data."""

from typing import Annotated, Literal

from pydantic import BaseModel, Field, StringConstraints

from app.schemas.itinerary import ItineraryStopInput


class AIItineraryRequest(BaseModel):
    group_size: int = Field(default=2, ge=1, le=100)
    interests: Annotated[str, StringConstraints(strip_whitespace=True, max_length=800)] = ""
    pace: Literal["relaxed", "balanced", "packed"] = "balanced"
    budget: Annotated[str, StringConstraints(strip_whitespace=True, max_length=200)] = ""


class AIItineraryDraft(BaseModel):
    stops: list[ItineraryStopInput] = Field(min_length=1, max_length=124)
    note: str = "AI suggestions may need verification. Check local hours and availability."


class AIItineraryApplyRequest(BaseModel):
    stops: list[ItineraryStopInput] = Field(min_length=1, max_length=124)
