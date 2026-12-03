"""Gemini-backed itinerary drafting. This service returns suggestions only."""

import json
import logging
import httpx
from fastapi import HTTPException

from app.config import settings
from app.models.itinerary import ItineraryStop
from app.models.trip import Trip
from app.schemas.ai_planner import AIItineraryDraft, AIItineraryRequest

logger = logging.getLogger(__name__)


def _response_schema() -> dict:
    return {
        "type": "OBJECT",
        "properties": {
            "stops": {
                "type": "ARRAY",
                "items": {
                    "type": "OBJECT",
                    "properties": {
                        "title": {"type": "STRING"},
                        "stop_date": {"type": "STRING"},
                        "local_time": {"type": "STRING", "nullable": True},
                        "location": {"type": "STRING", "nullable": True},
                        "notes": {"type": "STRING", "nullable": True},
                        "kind": {"type": "STRING", "enum": ["stop", "activity"]},
                        "route_details": {"type": "STRING", "nullable": True},
                    },
                    "required": ["title", "stop_date", "local_time", "location", "notes", "kind", "route_details"],
                },
            },
        },
        "required": ["stops"],
    }


def _trip_prompt(
    trip: Trip,
    request: AIItineraryRequest,
    existing_stops: list[ItineraryStop],
    member_count: int,
) -> str:
    existing = [
        {
            "date": stop.stop_date.isoformat(),
            "time": stop.local_time.strftime("%H:%M") if stop.local_time else None,
            "title": stop.title,
            "location": stop.location,
        }
        for stop in existing_stops
    ]
    return f"""Create a practical day-by-day itinerary suggestion for this group trip.

Trip context:
- Name: {trip.title}
- Destination: {trip.destination}
- Dates (inclusive): {trip.start_date.isoformat()} through {trip.end_date.isoformat()}
- Current members: {member_count}; planned group size from the host: {request.group_size}
- Interests: {request.interests or 'not specified'}
- Travel pace: {request.pace}
- Budget guidance: {request.budget or 'not specified'}
- Existing itinerary stops (do not duplicate; preserve them and suggest only useful gaps): {json.dumps(existing, ensure_ascii=False)}

Rules:
- Return JSON only in the required schema.
- Suggest 1 to 4 stops per day, with sensible gaps and no overpacked travel.
- Every stop_date must be inside the inclusive trip dates.
- Use kind "activity" and a local_time in HH:MM for timed activities; use kind "stop" for flexible stops.
- Keep location concise. Do not invent confirmed opening hours, bookings, live prices, weather, or availability.
- If a location is uncertain, describe it generally and say so in notes.
- Include short, useful notes; do not promise that recommendations are verified.
"""


async def draft_itinerary(
    trip: Trip,
    request: AIItineraryRequest,
    existing_stops: list[ItineraryStop],
    member_count: int,
) -> AIItineraryDraft:
    key = settings.GEMINI_API_KEY.get_secret_value().strip()
    if not key:
        raise HTTPException(
            status_code=503,
            detail="AI planning is not configured. Add GEMINI_API_KEY to the backend environment.",
        )

    url = f"https://generativelanguage.googleapis.com/v1beta/models/{settings.GEMINI_MODEL}:generateContent"
    payload = {
        "contents": [{"role": "user", "parts": [{"text": _trip_prompt(trip, request, existing_stops, member_count)}]}],
        "generationConfig": {
            "temperature": 0.4,
            "maxOutputTokens": 8192,
            "responseMimeType": "application/json",
            "responseSchema": _response_schema(),
        },
    }
    try:
        async with httpx.AsyncClient(timeout=httpx.Timeout(35.0, connect=5.0)) as client:
            response = await client.post(
                url,
                headers={"x-goog-api-key": key, "Content-Type": "application/json"},
                json=payload,
            )
            response.raise_for_status()
        text = response.json()["candidates"][0]["content"]["parts"][0]["text"]
        parsed = AIItineraryDraft.model_validate(json.loads(text))
    except httpx.TimeoutException as exc:
        logger.info("Gemini itinerary draft request timed out")
        raise HTTPException(status_code=504, detail="Gemini took too long to draft this itinerary. Please try again.") from exc
    except httpx.HTTPStatusError as exc:
        code = exc.response.status_code
        logger.warning("Gemini itinerary draft request failed with status %s", code)
        if code == 429:
            raise HTTPException(status_code=503, detail="Gemini is rate-limited right now. Please try again shortly.") from exc
        raise HTTPException(status_code=502, detail="Gemini could not draft this itinerary. Check the server API key and try again.") from exc
    except (httpx.HTTPError, KeyError, IndexError, TypeError, ValueError) as exc:
        logger.warning("Gemini returned an unusable itinerary draft")
        raise HTTPException(status_code=502, detail="Gemini returned an invalid itinerary draft. Please try again.") from exc

    first_day = trip.start_date
    last_day = trip.end_date
    for stop in parsed.stops:
        if not first_day <= stop.stop_date <= last_day:
            raise HTTPException(status_code=502, detail="Gemini suggested a stop outside the trip dates. Please try again.")
    return parsed
