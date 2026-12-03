"""Trip-scoped read and host management endpoints for itinerary stops."""

from datetime import date, datetime, timezone

import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.dependencies.auth import get_current_user
from app.dependencies.trip_access import (
    TRIP_MEMBERSHIP_NOT_FOUND,
    require_trip,
    require_trip_host,
    require_trip_member,
    require_visible_trip_membership,
)
from app.models.itinerary import ItineraryStop, SavedPlace, TripNextStop
from app.models.trip import Trip, TripMember
from app.models.user import User
from app.schemas.ai_planner import AIItineraryApplyRequest, AIItineraryDraft, AIItineraryRequest
from app.schemas.itinerary import (
    ItineraryDayOrder, ItinerarySnapshot, ItineraryStopInput, ItineraryStopResponse,
    SavedPlaceInput, SavedPlaceResponse, ScheduleSavedPlace,
)
from app.services.ai_trip_planner import draft_itinerary
from app.services.meeting_point import set_meeting_point
from app.trip_lifecycle import trip_end_reason


router = APIRouter(prefix="/trips/{trip_id}/itinerary", tags=["Itinerary"])


def require_trip_plan_editor(
    trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user),
) -> Trip:
    # Serialize planning writes with host transfers and trip closure.
    trip = require_trip(db, trip_id, for_update=True)
    require_trip_member(db, trip_id, user.id, missing_status=404, missing_detail=TRIP_MEMBERSHIP_NOT_FOUND)
    require_trip_host(trip, user.id, detail="Only the trip host can edit the plan.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. The plan is read-only.")
    return trip


def _validate_date(trip: Trip, day: date) -> None:
    if not trip.start_date <= day <= trip.end_date:
        raise HTTPException(status_code=422, detail="The stop date must be within the trip dates.")


def _get_stop(db: Session, trip_id: int, stop_id: int) -> ItineraryStop:
    stop = db.scalar(select(ItineraryStop).where(ItineraryStop.trip_id == trip_id, ItineraryStop.id == stop_id))
    if stop is None:
        raise HTTPException(status_code=404, detail="Itinerary stop not found.")
    return stop


def _get_saved_place(db: Session, trip_id: int, place_id: int) -> SavedPlace:
    place = db.scalar(select(SavedPlace).where(SavedPlace.trip_id == trip_id, SavedPlace.id == place_id))
    if place is None:
        raise HTTPException(status_code=404, detail="Saved place not found.")
    return place


def _next_position(db: Session, trip_id: int, day: date) -> int:
    return db.scalar(select(func.coalesce(func.max(ItineraryStop.position), -1)).where(
        ItineraryStop.trip_id == trip_id, ItineraryStop.stop_date == day,
    )) + 1


@router.post("/assistant/draft", response_model=AIItineraryDraft)
async def create_ai_itinerary_draft(
    payload: AIItineraryRequest,
    trip_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Return an AI itinerary suggestion without writing any trip data."""
    trip, _membership = require_visible_trip_membership(db, trip_id, user.id)
    require_trip_host(trip, user.id, detail="Only the trip host can generate an AI itinerary draft.")
    if trip_end_reason(trip.trip_status, trip.end_date, today=datetime.now(timezone.utc).date()):
        raise HTTPException(status_code=409, detail="This trip has ended. AI planning is unavailable.")
    if (trip.end_date - trip.start_date).days > 30:
        raise HTTPException(status_code=422, detail="AI itinerary drafts support trips up to 31 days.")

    existing_stops = db.scalars(select(ItineraryStop).where(
        ItineraryStop.trip_id == trip_id,
    ).order_by(ItineraryStop.stop_date, ItineraryStop.position).limit(100)).all()
    member_count = db.scalar(select(func.count()).select_from(TripMember).where(
        TripMember.trip_id == trip_id,
    )) or 1
    return await draft_itinerary(trip, payload, existing_stops, member_count)


@router.post("/assistant/apply", response_model=list[ItineraryStopResponse], status_code=status.HTTP_201_CREATED)
def apply_ai_itinerary_draft(
    payload: AIItineraryApplyRequest,
    trip: Trip = Depends(require_trip_plan_editor),
    db: Session = Depends(get_db),
):
    """Save the host-confirmed draft through the same date and ownership rules as planner edits."""
    next_positions: dict[date, int] = {}
    for stop_payload in payload.stops:
        _validate_date(trip, stop_payload.stop_date)
        if stop_payload.stop_date not in next_positions:
            next_positions[stop_payload.stop_date] = _next_position(db, trip.id, stop_payload.stop_date)

    stops = []
    for stop_payload in payload.stops:
        stop = ItineraryStop(
            trip_id=trip.id,
            position=next_positions[stop_payload.stop_date],
            **stop_payload.model_dump(),
        )
        next_positions[stop_payload.stop_date] += 1
        stops.append(stop)

    db.add_all(stops)
    db.flush()
    response = [ItineraryStopResponse.model_validate(stop) for stop in stops]
    db.commit()
    return response


@router.get("", response_model=list[ItineraryStopResponse])
def list_stops(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(select(ItineraryStop).where(ItineraryStop.trip_id == trip_id).order_by(
        ItineraryStop.stop_date, ItineraryStop.position,
    )).all()


@router.get("/snapshot", response_model=ItinerarySnapshot)
def get_itinerary_snapshot(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    rows = db.execute(select(ItineraryStop, TripNextStop.stop_id).outerjoin(
        TripNextStop, TripNextStop.trip_id == ItineraryStop.trip_id,
    ).where(ItineraryStop.trip_id == trip_id).order_by(ItineraryStop.stop_date, ItineraryStop.position)).all()
    return ItinerarySnapshot(stops=[row[0] for row in rows], next_stop_id=rows[0][1] if rows else None)


def _as_float(value) -> float | None:
    return None if value is None else round(float(value), 6)


def _append_stop(
    db: Session, trip: Trip, payload: ItineraryStopInput, place: SavedPlace | None = None,
) -> ItineraryStopResponse:
    _validate_date(trip, payload.stop_date)
    fields = payload.model_dump()
    if place is not None and not payload.sets_coordinates:
        fields.update(latitude=place.latitude, longitude=place.longitude)
    stop = ItineraryStop(
        trip_id=trip.id,
        position=_next_position(db, trip.id, payload.stop_date),
        saved_place_id=place.id if place else None,
        **fields,
    )
    db.add(stop)
    db.flush()
    result = ItineraryStopResponse.model_validate(stop)
    db.commit()
    return result


@router.post("", response_model=ItineraryStopResponse, status_code=status.HTTP_201_CREATED)
def create_stop(
    payload: ItineraryStopInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    return _append_stop(db, trip, payload)


@router.get("/next-stop", response_model=ItineraryStopResponse | None)
def get_next_stop(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalar(select(ItineraryStop).join(TripNextStop, TripNextStop.stop_id == ItineraryStop.id).where(
        TripNextStop.trip_id == trip_id, ItineraryStop.trip_id == trip_id,
    ))


async def _forecast(latitude: float, longitude: float, day: date) -> dict | None:
    try:
        async with httpx.AsyncClient(timeout=2.0) as client:
            response = await client.get("https://api.open-meteo.com/v1/forecast", params={
                "latitude": latitude, "longitude": longitude, "timezone": "auto",
                "start_date": day.isoformat(), "end_date": day.isoformat(),
                "daily": "temperature_2m_min,temperature_2m_max,precipitation_probability_max",
            })
            response.raise_for_status()
        daily = response.json()["daily"]
        index = daily["time"].index(day.isoformat())
        return {
            "low_c": daily["temperature_2m_min"][index], "high_c": daily["temperature_2m_max"][index],
            "rain_chance": daily["precipitation_probability_max"][index],
        }
    except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError):
        return None


@router.get("/next-stop/weather")
async def next_stop_weather(stop: ItineraryStop | None = Depends(get_next_stop)):
    if stop is None or stop.latitude is None or stop.longitude is None:
        return {"status": "no_stop"}
    delta = (stop.stop_date - datetime.now(timezone.utc).date()).days
    if not -1 <= delta <= 15:
        return {"status": "outside_forecast"}
    forecast = await _forecast(stop.latitude, stop.longitude, stop.stop_date)
    if forecast is None:
        return {"status": "unavailable"}
    return {"status": "available", "stop_id": stop.id, "date": stop.stop_date, **forecast}


@router.put("/next-stop/{stop_id}", response_model=ItineraryStopResponse)
def designate_next_stop(
    stop_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    stop = _get_stop(db, trip.id, stop_id)
    if stop.latitude is None or stop.longitude is None or (stop.latitude, stop.longitude) == (0, 0):
        raise HTTPException(status_code=422, detail="The next stop needs coordinates for directions.")
    link = db.get(TripNextStop, trip.id)
    if link is None:
        db.add(TripNextStop(trip_id=trip.id, stop_id=stop.id))
    elif link.stop_id == stop.id:
        return ItineraryStopResponse.model_validate(stop)
    else:
        link.stop_id = stop.id
    set_meeting_point(db, trip, name=stop.title, latitude=stop.latitude, longitude=stop.longitude)
    result = ItineraryStopResponse.model_validate(stop)
    db.commit()
    return result


@router.get("/places", response_model=list[SavedPlaceResponse])
def list_saved_places(trip_id: int, db: Session = Depends(get_db), user: User = Depends(get_current_user)):
    require_visible_trip_membership(db, trip_id, user.id)
    return db.scalars(select(SavedPlace).where(SavedPlace.trip_id == trip_id).order_by(SavedPlace.name, SavedPlace.id)).all()


@router.post("/places", response_model=SavedPlaceResponse, status_code=status.HTTP_201_CREATED)
def create_saved_place(
    payload: SavedPlaceInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    place = SavedPlace(trip_id=trip.id, **payload.model_dump())
    db.add(place)
    db.flush()
    result = SavedPlaceResponse.model_validate(place)
    db.commit()
    return result


@router.post("/places/{place_id}/schedule", response_model=ItineraryStopResponse, status_code=status.HTTP_201_CREATED)
def schedule_place(
    place_id: int, payload: ScheduleSavedPlace, trip: Trip = Depends(require_trip_plan_editor),
    db: Session = Depends(get_db),
):
    place = _get_saved_place(db, trip.id, place_id)
    details = ItineraryStopInput(title=place.name, stop_date=payload.stop_date, location=place.location)
    return _append_stop(db, trip, details, place)


@router.delete("/places/{place_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_saved_place(
    place_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    place = _get_saved_place(db, trip.id, place_id)
    # Also detach on SQLite installations where foreign keys are disabled.
    db.execute(update(ItineraryStop).where(
        ItineraryStop.trip_id == trip.id, ItineraryStop.saved_place_id == place.id,
    ).values(saved_place_id=None))
    db.delete(place)
    db.commit()


@router.put("/days/{day}/order", status_code=status.HTTP_204_NO_CONTENT)
def reorder_day(
    day: date, payload: ItineraryDayOrder, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    _validate_date(trip, day)
    stops = db.scalars(select(ItineraryStop).where(
        ItineraryStop.trip_id == trip.id, ItineraryStop.stop_date == day,
    )).all()
    by_id = {stop.id: stop for stop in stops}
    if len(payload.stop_ids) != len(by_id) or set(payload.stop_ids) != by_id.keys():
        raise HTTPException(status_code=409, detail="The order must contain every stop on this day exactly once.")

    # Move to unused positions first so an adjacent swap never violates uniqueness.
    temporary_start = max((stop.position for stop in stops), default=-1) + 1
    for index, stop in enumerate(stops):
        stop.position = temporary_start + index
    db.flush()
    for position, stop_id in enumerate(payload.stop_ids):
        by_id[stop_id].position = position
    db.commit()


@router.put("/{stop_id}", response_model=ItineraryStopResponse)
def update_stop(
    stop_id: int, payload: ItineraryStopInput, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db),
):
    stop = _get_stop(db, trip.id, stop_id)
    _validate_date(trip, payload.stop_date)
    if stop.stop_date != payload.stop_date:
        stop.position = _next_position(db, trip.id, payload.stop_date)
    exclude = set() if payload.sets_coordinates else {"latitude", "longitude"}
    for field, value in payload.model_dump(exclude=exclude).items():
        setattr(stop, field, value)
    link = db.get(TripNextStop, trip.id)
    if link is not None and link.stop_id == stop.id:
        if stop.latitude is None or stop.longitude is None:
            # The next stop must stay routable: drop the designation, not the pin rule.
            db.delete(link)
            db.flush()
            set_meeting_point(db, trip, name=None, latitude=None, longitude=None)
        elif (trip.meeting_point_name, _as_float(trip.meeting_point_lat), _as_float(trip.meeting_point_lng)) != (
            stop.title, _as_float(stop.latitude), _as_float(stop.longitude),
        ):
            set_meeting_point(db, trip, name=stop.title, latitude=stop.latitude, longitude=stop.longitude)
    result = ItineraryStopResponse.model_validate(stop)
    db.commit()
    return result


@router.delete("/{stop_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_stop(stop_id: int, trip: Trip = Depends(require_trip_plan_editor), db: Session = Depends(get_db)):
    stop = _get_stop(db, trip.id, stop_id)
    link = db.get(TripNextStop, trip.id)
    if link is not None and link.stop_id == stop.id:
        db.delete(link)
        db.flush()
        set_meeting_point(db, trip, name=None, latitude=None, longitude=None)
    db.delete(stop)
    db.commit()
