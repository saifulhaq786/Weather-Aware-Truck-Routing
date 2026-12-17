"""Trip route weather analysis endpoint."""

from __future__ import annotations

from django.http import HttpRequest
from ninja import Router

from api.rate_limit import enforce_rate_limit
from api.schemas import TripAnalyzeRequestSchema, TripAnalyzeResponseSchema
from api.services.trip_orchestrator import analyze_trip

router = Router(tags=["trips"])


@router.post("/trips/analyze/", response=TripAnalyzeResponseSchema)
async def trips_analyze(
    request: HttpRequest, payload: TripAnalyzeRequestSchema
) -> dict[str, object]:
    """Analyze 3 routes, checkpoint weather risks, route recommendation, and 0-48h heatmap."""
    await enforce_rate_limit(request, "trips_min", limit=20, window_seconds=60)
    await enforce_rate_limit(request, "trips_hr", limit=200, window_seconds=3600)

    return await analyze_trip(
        origin_label=payload.origin.label,
        origin_lat=payload.origin.lat,
        origin_lng=payload.origin.lng,
        dest_label=payload.destination.label,
        dest_lat=payload.destination.lat,
        dest_lng=payload.destination.lng,
        departure_raw=payload.departure_utc,
        load_weight_lbs=payload.load_weight_lbs,
        interval_miles=payload.interval_miles,
        heatmap_width=payload.heatmap_width,
        heatmap_height=payload.heatmap_height,
        force_refresh=payload.force_refresh,
    )
