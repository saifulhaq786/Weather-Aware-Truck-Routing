"""Pydantic v2 request/response schemas (Single Source of Truth for OpenAPI & TypeScript)."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from domain.geo import haversine_miles
from domain.models import (
    HazardType,
    RiskCode,
    RouteSource,
    SamplingInterval,
    WeatherStatus,
    WinningCriterion,
)
from ninja import Schema
from pydantic import Field, field_validator, model_validator


class HealthProvidersSchema(Schema):
    geocoder: str
    routing: str
    weather: str


class HealthResponseSchema(Schema):
    status: Literal["ok"]
    redis: Literal["ok", "fallback_locmem"]
    providers: HealthProvidersSchema
    version: str


class GeocodeSuggestionSchema(Schema):
    label: str
    city: str
    state: str
    state_code: str
    lat: float
    lng: float
    timezone_iana: str | None = None


class GeocodeSuggestResponseSchema(Schema):
    query: str
    provider: str
    suggestions: list[GeocodeSuggestionSchema]


class EndpointLocationSchema(Schema):
    label: str = Field(..., min_length=1, max_length=200)
    lat: float = Field(..., ge=-90.0, le=90.0)
    lng: float = Field(..., ge=-180.0, le=180.0)


class TripAnalyzeRequestSchema(Schema):
    origin: EndpointLocationSchema
    destination: EndpointLocationSchema
    departure_utc: str | None = Field(
        default=None,
        description="ISO-8601 timestamp (UTC or naive origin local time), or null/'now'.",
    )
    load_weight_lbs: float = Field(..., ge=0.0, le=120_000.0)
    interval_miles: SamplingInterval = 25
    heatmap_width: int = Field(default=192, ge=64, le=256)
    heatmap_height: int = Field(default=128, ge=64, le=192)
    force_refresh: bool = False

    @field_validator("interval_miles")
    @classmethod
    def _validate_interval(cls, val: int) -> SamplingInterval:
        if val not in (10, 25, 50):
            raise ValueError("interval_miles must be 10, 25, or 50.")
        return val  # type: ignore[return-value]

    @model_validator(mode="after")
    def _validate_distinct_endpoints(self) -> TripAnalyzeRequestSchema:
        dist = haversine_miles(
            self.origin.lat, self.origin.lng, self.destination.lat, self.destination.lng
        )
        if dist < 1.0:
            raise ValueError("Origin and destination must be at least 1.0 mile apart.")
        return self


class TriggeredRuleSchema(Schema):
    code: str
    category: Literal["wind", "rain", "snow", "load", "advisory"]
    from_risk: RiskCode | None = None
    to_risk: RiskCode
    reason: str


class CheckpointSchema(Schema):
    checkpoint_index: int
    mile_marker: float
    segment_miles_weight: float
    lat: float
    lng: float
    eta_utc: datetime
    eta_local: str
    eta_offset_hours: float
    timezone_iana: str
    timezone_abbr: str
    wind_mph: float
    wind_gust_mph: float
    rain_in_hr: float
    snow_in_hr: float
    weather_status: WeatherStatus
    gust_advisory: bool
    base_risk: RiskCode
    final_risk: RiskCode
    load_escalated: bool
    dominant_hazard: HazardType
    triggered_rules: list[TriggeredRuleSchema]
    wind_direction_deg: float | None = None
    wind_compass: str | None = None
    route_bearing_deg: float | None = None
    crosswind_mph: float | None = None
    temperature_f: float | None = None
    visibility_miles: float | None = None
    freezing_precip_risk: bool = False


class RiskBreakdownSchema(Schema):
    low_miles: float
    moderate_miles: float
    high_miles: float
    severe_miles: float
    no_travel_miles: float


class GeoJsonLineStringSchema(Schema):
    type: Literal["LineString"] = "LineString"
    coordinates: list[tuple[float, float]]  # [lng, lat] GeoJSON order


class NavigationStepSchema(Schema):
    step_index: int
    maneuver: str
    instruction: str
    road_name: str
    distance_miles: float
    cumulative_miles: float
    duration_seconds: int
    lat: float
    lng: float
    bearing_deg: float
    eta_local: str
    timezone_abbr: str
    eta_offset_hours: float
    weather_risk: RiskCode
    wind_mph: float
    crosswind_mph: float | None = None


class RouteOptionSchema(Schema):
    route_id: str
    label: str
    source: RouteSource
    is_recommended: bool
    recommendation_rank: int
    recommendation_reason: str
    eta_tier_used: str
    total_distance_miles: float
    duration_seconds: int
    eta_arrival_utc: datetime
    eta_arrival_local: str
    avg_risk_score: float
    max_risk_level: RiskCode
    has_no_travel: bool
    load_escalated_count: int
    load_escalated_miles: float
    has_uncertain_forecast: bool
    risk_breakdown: RiskBreakdownSchema
    geometry_geojson: GeoJsonLineStringSchema
    checkpoints: list[CheckpointSchema]
    directions: list[NavigationStepSchema] = Field(default_factory=list)


class DepartureAdvisorySchema(Schema):
    delay_hours: int
    suggested_departure_utc: datetime
    suggested_departure_local: str
    suggested_route_id: str
    expected_no_travel_miles: float
    reason: str


class HeatmapGridSchema(Schema):
    width: int
    height: int
    bbox: tuple[float, float, float, float]
    merc_y_north: float
    merc_y_south: float
    cell_size_miles: float
    buffer_miles: float
    active_cell_count: int


def _default_band_labels() -> list[RiskCode]:
    return ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"]


class HeatmapQuantizationSchema(Schema):
    scheme: Literal["piecewise_risk_bands_v1"] = "piecewise_risk_bands_v1"
    stops: list[int] = Field(default_factory=lambda: [51, 102, 153, 204])
    bands: list[int] = Field(default_factory=lambda: [0, 51, 102, 153, 204, 255])
    band_labels: list[RiskCode] = Field(default_factory=_default_band_labels)
    wind_max_mph: float = 75.0
    rain_max_in_hr: float = 2.0
    snow_max_in_hr: float = 5.0
    wind_stops_mph: list[float] = Field(default_factory=lambda: [0.0, 25.0, 35.0, 45.0, 55.0, 75.0])
    rain_stops_in_hr: list[float] = Field(
        default_factory=lambda: [0.0, 0.10, 0.25, 0.50, 1.00, 2.00]
    )
    snow_stops_in_hr: list[float] = Field(default_factory=lambda: [0.0, 0.5, 1.0, 2.0, 3.0, 5.0])


class HeatmapPayloadSchema(Schema):
    base_utc: datetime
    hour_count: int
    grid: HeatmapGridSchema
    quantization: HeatmapQuantizationSchema
    cell_indices_b64: str
    feather_alpha_b64: str
    frames_risk_b64: str
    frames_wind_b64: str
    frames_rain_b64: str
    frames_snow_b64: str


class CacheHitsSchema(Schema):
    route: bool
    weather_nodes: int


class WeatherAlertSchema(Schema):
    id: str
    event: str
    severity: str
    urgency: str
    headline: str
    area_desc: str
    expires_utc: str | None = None


class TripMetaSchema(Schema):
    routing_provider: str
    weather_source: str
    weather_grid_deg: float
    weather_nodes_fetched: int
    cache_hits: CacheHitsSchema
    compute_ms: int
    forecast_truncated: bool
    weather_observed_at_utc: datetime
    active_alerts_count: int = 0


class TripAnalyzeResponseSchema(Schema):
    request_id: str
    meta: TripMetaSchema
    origin: EndpointLocationSchema
    destination: EndpointLocationSchema
    departure_utc: datetime
    departure_local: str
    departure_timezone: str
    interval_miles: SamplingInterval
    load_weight_lbs: float
    recommended_route_id: str
    all_routes_impassable: bool
    winning_criterion: WinningCriterion
    recommendation_rationale: str
    departure_advisory: DepartureAdvisorySchema | None = None
    warnings: list[str]
    active_alerts: list[WeatherAlertSchema] = Field(default_factory=list)
    routes: list[RouteOptionSchema]
    heatmap: HeatmapPayloadSchema


class ErrorDetailSchema(Schema):
    code: str
    message: str
    details: dict[str, Any] = Field(default_factory=dict)
    retry_after_seconds: int | None = None
    request_id: str


class ErrorEnvelopeSchema(Schema):
    error: ErrorDetailSchema
