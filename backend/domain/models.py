"""Canonical pure-Python domain types for routing, weather, risk, and heatmap encoding."""

from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from enum import IntEnum
from typing import Literal


class RiskLevel(IntEnum):
    """Ordered 5-tier risk severity scale (1..5 preserves non-zero numeric baseline)."""

    LOW = 1
    MODERATE = 2
    HIGH = 3
    SEVERE = 4
    NO_TRAVEL = 5

    @property
    def label(self) -> str:
        """Human-readable label for UI cards and triggered rules."""
        return {
            RiskLevel.LOW: "Low",
            RiskLevel.MODERATE: "Moderate",
            RiskLevel.HIGH: "High",
            RiskLevel.SEVERE: "Severe",
            RiskLevel.NO_TRAVEL: "No Travel",
        }[self]

    @property
    def code(self) -> RiskCode:
        """Canonical uppercase wire code."""
        mapping: dict[RiskLevel, RiskCode] = {
            RiskLevel.LOW: "LOW",
            RiskLevel.MODERATE: "MODERATE",
            RiskLevel.HIGH: "HIGH",
            RiskLevel.SEVERE: "SEVERE",
            RiskLevel.NO_TRAVEL: "NO_TRAVEL",
        }
        return mapping[self]


RiskCode = Literal["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"]
HazardType = Literal["WIND", "RAIN", "SNOW", "NONE"]
SamplingInterval = Literal[10, 25, 50]
RouteSource = Literal[
    "api_primary",
    "api_alternative",
    "detour_left",
    "detour_right",
    "detour_extended",
]
EtaTier = Literal["annotations", "instruction_anchors", "steps", "uniform_fallback"]
WeatherStatus = Literal["ok", "beyond_horizon", "unavailable"]
TemporalSemantics = Literal["instantaneous", "preceding_hour_sum", "following_hour_sum"]
WinningCriterion = Literal[
    "safety_no_travel",
    "fewest_severe_miles",
    "fewest_high_miles",
    "lowest_avg_risk",
    "shortest_travel_time",
    "only_route",
]


class DomainValidationError(ValueError):
    """Pure domain validation error mapped to HTTP 422 by the API layer."""

    def __init__(self, code: str, message: str, details: dict[str, object] | None = None) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.details = details or {}


@dataclass(frozen=True)
class InstructionAnchor:
    """Cumulative road milestone from routing guidance (e.g., TomTom instructions)."""

    point_index: int
    route_offset_meters: float
    travel_time_seconds: float
    road_name: str = ""
    maneuver: str = ""
    instruction: str = ""
    exit_number: str = ""


@dataclass(frozen=True)
class RouteStep:
    """Maneuver-level routing segment."""

    distance_meters: float
    duration_seconds: float
    coords: tuple[tuple[float, float], ...]  # (lat, lng)
    road_name: str = ""
    maneuver: str = ""
    instruction: str = ""


@dataclass(frozen=True)
class RawRouteData:
    """Provider-normalized route geometry and timing profile."""

    coords: tuple[tuple[float, float], ...]  # N+1 (lat, lng) vertices
    distance_meters: float
    duration_seconds: float
    source: RouteSource
    summary_name: str = ""
    edge_distances_meters: tuple[float, ...] | None = None
    edge_durations_seconds: tuple[float, ...] | None = None
    instruction_anchors: tuple[InstructionAnchor, ...] = ()
    steps: tuple[RouteStep, ...] = ()


@dataclass(frozen=True)
class HourlyWeatherSeries:
    """UTC-aligned hourly weather forecast for a single geographic coordinate."""

    timestamps_utc: tuple[datetime, ...]  # Strictly monotonic hourly UTC
    wind_mph: tuple[float, ...]
    wind_gust_mph: tuple[float, ...]
    rain_in_hr: tuple[float, ...]  # rain + showers combined
    snow_in_hr: tuple[float, ...]  # physical snow depth rate in/hr
    wind_semantics: TemporalSemantics = "instantaneous"
    precip_semantics: TemporalSemantics = "preceding_hour_sum"
    snow_source_type: Literal["direct_depth", "swe_estimated"] = "direct_depth"
    wind_direction_deg: tuple[float, ...] = ()
    temperature_f: tuple[float, ...] = ()
    visibility_miles: tuple[float, ...] = ()


@dataclass(frozen=True)
class WeatherSample:
    """Interpolated physical weather parameters at a specific timestamp."""

    wind_mph: float
    wind_gust_mph: float
    rain_in_hr: float
    snow_in_hr: float
    status: WeatherStatus = "ok"
    gust_advisory: bool = False
    wind_direction_deg: float | None = None
    wind_compass: str | None = None
    temperature_f: float | None = None
    visibility_miles: float | None = None


@dataclass(frozen=True)
class TriggeredRule:
    """Explainable weather or load rule fired at a checkpoint."""

    code: str
    category: Literal["wind", "rain", "snow", "load", "advisory"]
    from_risk: RiskCode | None
    to_risk: RiskCode
    reason: str


@dataclass(frozen=True)
class CheckpointEvaluation:
    """Evaluated route checkpoint with ETA, weather, risk, and Voronoi weight."""

    checkpoint_index: int
    mile_marker: float
    segment_miles_weight: float
    lat: float
    lng: float
    elapsed_seconds: float
    eta_utc: datetime
    eta_local_iso: str
    eta_offset_hours: float
    timezone_iana: str
    timezone_abbr: str
    weather: WeatherSample
    wind_risk: RiskLevel
    rain_risk: RiskLevel
    snow_risk: RiskLevel
    base_risk: RiskLevel
    final_risk: RiskLevel
    load_escalated: bool
    dominant_hazard: HazardType
    triggered_rules: tuple[TriggeredRule, ...] = field(default_factory=tuple)
    route_bearing_deg: float | None = None
    crosswind_mph: float | None = None
    freezing_precip_risk: bool = False


@dataclass(frozen=True)
class RouteRiskSummary:
    """Aggregated route risk and mileage breakdown."""

    overall_max_risk: RiskLevel
    is_passable: bool
    avg_risk_score: float
    low_miles: float
    moderate_miles: float
    high_miles: float
    severe_miles: float
    no_travel_miles: float
    load_escalated_count: int
    load_escalated_miles: float
    has_uncertain_forecast: bool


ManeuverType = Literal[
    "depart",
    "arrive",
    "turn_left",
    "turn_right",
    "slight_left",
    "slight_right",
    "sharp_left",
    "sharp_right",
    "merge",
    "fork_left",
    "fork_right",
    "roundabout",
    "uturn",
    "straight",
]


@dataclass(frozen=True)
class NavigationStep:
    """Google-Maps-style turn maneuver with compass bearing, ETA, and weather risk."""

    step_index: int
    maneuver: ManeuverType
    instruction: str
    road_name: str
    distance_miles: float
    cumulative_miles: float
    duration_seconds: int
    lat: float
    lng: float
    bearing_deg: float
    eta_local_iso: str
    timezone_abbr: str
    eta_offset_hours: float
    weather_risk: RiskCode
    wind_mph: float
    crosswind_mph: float | None = None


@dataclass(frozen=True)
class RouteEvaluation:
    """Complete evaluated route option ready for recommendation ranking."""

    route_id: str
    label: str
    source: RouteSource
    recommendation_rank: int
    is_recommended: bool
    recommendation_reason: str
    total_distance_miles: float
    duration_seconds: int
    eta_arrival_utc: datetime
    eta_arrival_local_iso: str
    eta_tier_used: EtaTier
    coords: tuple[tuple[float, float], ...]  # (lat, lng)
    risk_summary: RouteRiskSummary
    checkpoints: tuple[CheckpointEvaluation, ...]
    navigation_steps: tuple[NavigationStep, ...] = ()


@dataclass(frozen=True)
class DepartureAdvisory:
    """Earliest safer departure window when all routes have No Travel segments."""

    delay_hours: int
    suggested_departure_utc: datetime
    suggested_departure_local_iso: str
    suggested_route_id: str
    expected_no_travel_miles: float
    reason: str


@dataclass(frozen=True)
class RouteRecommendationResult:
    """Ranked 3-route recommendation output."""

    routes: tuple[RouteEvaluation, ...]
    recommended_route_id: str
    all_routes_impassable: bool
    winning_criterion: WinningCriterion
    recommendation_rationale: str
    departure_advisory: DepartureAdvisory | None = None
    warnings: tuple[str, ...] = field(default_factory=tuple)


@dataclass(frozen=True)
class HeatmapGridMeta:
    """Web Mercator grid metadata for ImageSource projection parity."""

    width: int
    height: int
    bbox: tuple[float, float, float, float]  # [west, south, east, north]
    merc_y_north: float
    merc_y_south: float
    cell_size_miles: float
    buffer_miles: float
    active_cell_count: int


@dataclass(frozen=True)
class HeatmapPayload:
    """Compact 49-frame pre-quantized corridor weather heatmap payload."""

    base_utc: datetime
    hour_count: int
    grid: HeatmapGridMeta
    cell_indices_b64: str
    feather_alpha_b64: str
    frames_risk_b64: str
    frames_wind_b64: str
    frames_rain_b64: str
    frames_snow_b64: str
