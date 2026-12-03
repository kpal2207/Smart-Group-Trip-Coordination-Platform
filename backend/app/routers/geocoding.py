"""Authenticated place search for the map location picker."""

from fastapi import APIRouter, Depends, Query

from app.dependencies.auth import get_current_user
from app.models.user import User
from app.schemas.geocoding import GeocodeSearchResponse, ReverseGeocodeResponse
from app.services import geocoding
from app.services.rate_limits import enforce_rate_limit

router = APIRouter(prefix="/geocode", tags=["Geocoding"])


@router.get("/search", response_model=GeocodeSearchResponse, summary="Search places by name or address")
async def search(
    q: str = Query(min_length=2, max_length=200, pattern=r".*\S.*"),
    current_user: User = Depends(get_current_user),
) -> GeocodeSearchResponse:
    enforce_rate_limit("geocode", current_user.id)
    results, available = await geocoding.search_places(q)
    return GeocodeSearchResponse(results=results, available=available)


@router.get("/reverse", response_model=ReverseGeocodeResponse, summary="Describe the place at a coordinate")
async def reverse(
    lat: float = Query(ge=-90, le=90),
    lng: float = Query(ge=-180, le=180),
    current_user: User = Depends(get_current_user),
) -> ReverseGeocodeResponse:
    enforce_rate_limit("geocode", current_user.id)
    result, available = await geocoding.reverse_geocode(lat, lng)
    return ReverseGeocodeResponse(result=result, available=available)
