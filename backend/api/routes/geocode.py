"""Geocoding autocomplete proxy endpoint."""

from __future__ import annotations

from typing import Annotated

from django.http import HttpRequest
from ninja import Query, Router

from api.rate_limit import enforce_rate_limit
from api.schemas import GeocodeSuggestResponseSchema
from api.services.trip_orchestrator import suggest_places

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
