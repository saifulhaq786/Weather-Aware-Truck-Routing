"""Geocoding autocomplete proxy endpoint."""

from __future__ import annotations

from typing import Annotated

from django.http import HttpRequest
from ninja import Query, Router

from api.rate_limit import enforce_rate_limit
from api.schemas import GeocodeSuggestionSchema, GeocodeSuggestResponseSchema
from api.services.trip_orchestrator import reverse_place, suggest_places

router = Router(tags=["geocoding"])


@router.get("/geocode/suggest/", response=GeocodeSuggestResponseSchema)
async def geocode_suggest(
    request: HttpRequest,
    q: Annotated[str, Query(min_length=2, max_length=120)],
    limit: Annotated[int, Query(ge=1, le=8)] = 5,
) -> dict[str, object]:
    """Return global place suggestions with coordinates and IANA timezones."""
    await enforce_rate_limit(request, "geocode", limit=60, window_seconds=60)
    provider_name, suggestions = await suggest_places(q, limit=limit)
    return {
        "query": q,
        "provider": provider_name,
        "suggestions": [
            {
                "label": s.label,
                "city": s.city,
                "state": s.state,
                "state_code": s.state_code,
                "lat": s.lat,
                "lng": s.lng,
                "timezone_iana": s.timezone_iana,
            }
            for s in suggestions
        ],
    }


@router.get("/geocode/reverse/", response=GeocodeSuggestionSchema)
async def geocode_reverse(
    request: HttpRequest,
    lat: Annotated[float, Query(ge=-90.0, le=90.0)],
    lng: Annotated[float, Query(ge=-180.0, le=180.0)],
) -> dict[str, object]:
    """Reverse-geocode a clicked map point or GPS coordinate with its IANA timezone."""
    await enforce_rate_limit(request, "geocode", limit=60, window_seconds=60)
    hit = await reverse_place(lat, lng)
    return {
        "label": hit.label,
        "city": hit.city,
        "state": hit.state,
        "state_code": hit.state_code,
        "lat": hit.lat,
        "lng": hit.lng,
        "timezone_iana": hit.timezone_iana,
    }
