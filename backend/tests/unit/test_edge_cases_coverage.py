"""Targeted edge-case unit tests achieving >=95% coverage across backend/domain."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

import pytest
from domain.detour import (
    compute_corridor_overlap,
    is_out_and_back_spur,
    plan_detour_waypoints,
    select_detour_routes,
)
from domain.geo import (
    METERS_PER_MILE,
    decode_polyline,
    sample_route_checkpoints,
)
from domain.heatmap_encoder import (
    quantize_rain_u8,
    quantize_snow_u8,
    quantize_wind_u8,
)
from domain.models import (
    DomainValidationError,
    HourlyWeatherSeries,
    RawRouteData,
    RouteStep,
)
from domain.risk_engine import (
    evaluate_route,
    recommend_routes,
)
from domain.timezones import parse_departure_datetime, resolve_timezone
from domain.weather_interp import (
    convert_rain_to_in_hr,
    convert_snow_to_in_hr,
    convert_wind_to_mph,
    sample_weather_at,
)
from tests.conftest import make_constant_series


def test_unit_conversions_and_temporal_semantics_variants() -> None:
    assert convert_wind_to_mph(100.0, "km/h") == round(100_000.0 / 1609.344, 6)
    assert convert_wind_to_mph(50.0, "kn") == round(50.0 * 1852.0 / 1609.344, 6)
    assert convert_wind_to_mph(35.0, "mph") == 35.0
    assert convert_rain_to_in_hr(2.54, "cm") == 1.0
    assert convert_rain_to_in_hr(0.0254, "m") == 1.0
    assert convert_rain_to_in_hr(0.75, "inch") == 0.75
    assert convert_snow_to_in_hr(1.0, "in") == 1.0
    assert convert_snow_to_in_hr(0.254, "m") == 10.0
    assert convert_snow_to_in_hr(2.54, "mm_swe", snow_to_liquid_ratio=10.0) == 1.0

    with pytest.raises(ValueError):
        convert_wind_to_mph(10.0, "furlongs")
    with pytest.raises(ValueError):
        convert_rain_to_in_hr(1.0, "gallons")
    with pytest.raises(ValueError):
        convert_snow_to_in_hr(1.0, "liters")

    t0 = datetime(2026, 12, 15, 14, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=1)
    # following_hour_sum (e.g., NWS) and instantaneous precip semantics
    s_follow = HourlyWeatherSeries(
        (t0, t1),
        (10.0, 20.0),
        (15.0, 25.0),
        (0.4, 0.8),
        (0.0, 1.0),
        precip_semantics="following_hour_sum",
    )
    assert sample_weather_at(s_follow, t0 + timedelta(minutes=30)).rain_in_hr == 0.4

    s_inst = HourlyWeatherSeries(
        (t0, t1),
        (10.0, 20.0),
        (15.0, 25.0),
        (0.4, 0.8),
        (0.0, 1.0),
        precip_semantics="instantaneous",
    )
    assert sample_weather_at(s_inst, t0 + timedelta(minutes=30)).rain_in_hr == 0.6

    s_empty = HourlyWeatherSeries((), (), (), (), ())
    assert sample_weather_at(s_empty, t0).status == "unavailable"
    assert sample_weather_at(s_follow, t0 - timedelta(hours=3)).status == "beyond_horizon"


def test_timezones_fallback_and_dst_fall_back_and_future_cap() -> None:
    # Mid-ocean coordinate triggers Etc/GMT fallback cleanly
    ocean_tz = resolve_timezone(25.0, -105.0)
    assert "Etc/GMT" in ocean_tz.key or "America" in ocean_tz.key
    assert resolve_timezone(0.0, 0.0).key in {"UTC", "Etc/GMT"}

    # Fall-back repeated hour (2026-11-01 01:30 in America/New_York)
    now_ref = datetime(2026, 10, 31, 18, 0, tzinfo=UTC)
    _, dep_local, _, warnings = parse_departure_datetime(
        "2026-11-01T01:30:00", 40.7128, -74.0060, now_utc=now_ref
    )
    assert dep_local.endswith("-04:00")  # fold=0 EDT
    assert any("fall-back" in w.lower() for w in warnings)

    with pytest.raises(DomainValidationError) as future_exc:
        parse_departure_datetime(
            (now_ref + timedelta(days=20)).isoformat(), 40.7128, -74.0060, now_utc=now_ref
        )
    assert future_exc.value.code == "FORECAST_HORIZON_EXCEEDED"


def test_steps_eta_tier_and_geometry_guards() -> None:
    deg_20 = 20.0 / 69.0934
    deg_50 = 50.0 / 69.0934
    p0, p1, p2 = (0.0, 0.0), (0.0, deg_20), (0.0, deg_50)
    raw_steps = RawRouteData(
        coords=(p0, p1, p2),
        distance_meters=50.0 * METERS_PER_MILE,
        duration_seconds=5400.0,
        source="api_primary",
        steps=(
            RouteStep(20.0 * METERS_PER_MILE, 3600.0, (p0, p1), "City Blvd"),
            RouteStep(30.0 * METERS_PER_MILE, 1800.0, (p1, p2), "I-80"),
        ),
    )
    cps, tier = sample_route_checkpoints(raw_steps, interval_miles=25)
    assert tier == "steps"
    assert abs(cps[1][4] - 3900.0) < 1e-2

    # Distance-cursor step fallback when step coords are empty (like HERE actions)
    raw_here_steps = RawRouteData(
        coords=(p0, p1, p2),
        distance_meters=50.0 * METERS_PER_MILE,
        duration_seconds=5400.0,
        source="api_primary",
        steps=(
            RouteStep(20.0 * METERS_PER_MILE, 3600.0, (), "City"),
            RouteStep(30.0 * METERS_PER_MILE, 1800.0, (), "Hwy"),
        ),
    )
    cps_h, tier_h = sample_route_checkpoints(raw_here_steps, interval_miles=25)
    assert tier_h == "steps"
    assert abs(cps_h[1][4] - 3900.0) < 1e-1

    with pytest.raises(DomainValidationError):
        decode_polyline("abc", precision=6)


def test_quantize_ceiling_caps_and_wave2_detours_and_tie_reasons() -> None:
    assert quantize_wind_u8(90.0) == 255
    assert quantize_wind_u8(0.0) == 0
    assert quantize_rain_u8(3.0) == 255
    assert quantize_rain_u8(0.30) in range(102, 153)
    assert quantize_snow_u8(0.75) in range(51, 102)
    assert quantize_snow_u8(1.5) in range(102, 153)
    assert quantize_snow_u8(2.5) in range(153, 204)

    primary = RawRouteData(
        coords=((41.14, -104.82), (41.30, -108.00), (40.76, -111.89)),
        distance_meters=420.0 * METERS_PER_MILE,
        duration_seconds=22_000.0,
        source="api_primary",
    )
    w2 = plan_detour_waypoints(primary, wave=2)
    assert len(w2) == 4
    assert is_out_and_back_spur(((0.0, 0.0), (0.0, 1.0)), ((0.0, 1.0), (0.0, 2.0))) is False
    assert compute_corridor_overlap(primary.coords, primary.coords, 5.0) == 1.0

    overshoot = RawRouteData(
        coords=((41.14, -104.82), (45.0, -108.00), (40.76, -111.89)),
        distance_meters=900.0 * METERS_PER_MILE,
        duration_seconds=50_000.0,
        source="detour_left",
    )
    assert len(select_detour_routes([primary], [overshoot], relax_bounds=False)) == 1

    # Single-route tie rationale check & Tier 2/3 rationale checks
    t0 = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    nodes = [(41.14, -104.82), (40.76, -111.89)]
    calm = [make_constant_series(t0, wind_mph=10.0) for _ in nodes]
    e1 = evaluate_route("r1", "I-80", primary, t0, 20_000.0, 50, nodes, calm)
    only_res = recommend_routes([e1])
    assert only_res.winning_criterion == "only_route"
    assert len(only_res.warnings) == 1

    # Tier 2 (fewest_high_miles) and Tier 3 (lowest_avg_risk)
    high_series = [make_constant_series(t0, wind_mph=38.0), make_constant_series(t0, wind_mph=10.0)]
    mod_series = [make_constant_series(t0, wind_mph=28.0), make_constant_series(t0, wind_mph=10.0)]
    e_high = evaluate_route("rH", "High", primary, t0, 20_000.0, 50, nodes, high_series)
    e_mod = evaluate_route("rM", "Mod", primary, t0, 20_000.0, 50, nodes, mod_series)
    tier2 = recommend_routes([e_high, e_mod])
    assert tier2.winning_criterion == "fewest_high_miles"

    tier3 = recommend_routes([e_mod, e1])
    assert tier3.winning_criterion == "lowest_avg_risk"
