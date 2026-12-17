"""Exhaustive boundary & load-rule unit tests (GT-01 and GT-02)."""

from __future__ import annotations

import pytest
from domain.models import DomainValidationError, RiskLevel
from domain.risk_engine import (
    classify_rain,
    classify_snow,
    classify_wind,
    evaluate_checkpoint_risk,
)


@pytest.mark.parametrize(
    ("wind_mph", "expected"),
    [
        (-2.0, RiskLevel.LOW),
        (0.0, RiskLevel.LOW),
        (24.9999, RiskLevel.LOW),
        (25.0, RiskLevel.MODERATE),
        (34.9999, RiskLevel.MODERATE),
        (35.0, RiskLevel.HIGH),
        (44.9999, RiskLevel.HIGH),
        (45.0, RiskLevel.SEVERE),
        (54.9999, RiskLevel.SEVERE),
        (55.0, RiskLevel.NO_TRAVEL),
        (82.0, RiskLevel.NO_TRAVEL),
    ],
)
def test_gt01_wind_threshold_boundaries(wind_mph: float, expected: RiskLevel) -> None:
    assert classify_wind(wind_mph) == expected


@pytest.mark.parametrize(
    ("rain_in_hr", "expected"),
    [
        (-0.5, RiskLevel.LOW),
        (0.0, RiskLevel.LOW),
        (0.0999, RiskLevel.LOW),
        (0.10, RiskLevel.MODERATE),
        (0.2499, RiskLevel.MODERATE),
        (0.25, RiskLevel.HIGH),
        (0.4999, RiskLevel.HIGH),
        (0.50, RiskLevel.SEVERE),
        (1.00, RiskLevel.SEVERE),
        (1.0001, RiskLevel.NO_TRAVEL),
    ],
)
def test_gt01_rain_threshold_boundaries(rain_in_hr: float, expected: RiskLevel) -> None:
    assert classify_rain(rain_in_hr) == expected


@pytest.mark.parametrize(
    ("snow_in_hr", "expected"),
    [
        (-0.1, RiskLevel.LOW),
        (0.0, RiskLevel.LOW),
        (0.4999, RiskLevel.LOW),
        (0.50, RiskLevel.MODERATE),
        (0.9999, RiskLevel.MODERATE),
        (1.00, RiskLevel.HIGH),
        (1.9999, RiskLevel.HIGH),
        (2.00, RiskLevel.SEVERE),
        (3.00, RiskLevel.SEVERE),
        (3.0001, RiskLevel.NO_TRAVEL),
    ],
)
def test_gt01_snow_threshold_boundaries(snow_in_hr: float, expected: RiskLevel) -> None:
    assert classify_snow(snow_in_hr) == expected


def test_gt02_load_rules_strict_inequalities_and_monotonicity() -> None:
    # Case A: 45 mph + 30,000 lb -> stays Severe (strict > 30,000)
    _, _, _, base_a, final_a, esc_a, dom_a, rules_a, _ = evaluate_checkpoint_risk(
        wind_mph=45.0, rain_in_hr=0.0, snow_in_hr=0.0, load_weight_lbs=30_000.0
    )
    assert base_a == RiskLevel.SEVERE
    assert final_a == RiskLevel.SEVERE
    assert esc_a is False
    assert dom_a == "WIND"
    assert all(r.code != "LOAD_WIND_45_54_OVER_30K" for r in rules_a)

    # Case B: 45 mph + 30,001 lb -> No Travel
    _, _, _, base_b, final_b, esc_b, _, rules_b, _ = evaluate_checkpoint_risk(
        wind_mph=45.0, rain_in_hr=0.0, snow_in_hr=0.0, load_weight_lbs=30_001.0
    )
    assert base_b == RiskLevel.SEVERE
    assert final_b == RiskLevel.NO_TRAVEL
    assert esc_b is True
    assert any(r.code == "LOAD_WIND_45_54_OVER_30K" for r in rules_b)

    # Case C: 35 mph + 40,000 lb -> stays High (strict > 40,000)
    _, _, _, base_c, final_c, esc_c, _, _, _ = evaluate_checkpoint_risk(
        wind_mph=35.0, rain_in_hr=0.0, snow_in_hr=0.0, load_weight_lbs=40_000.0
    )
    assert base_c == RiskLevel.HIGH
    assert final_c == RiskLevel.HIGH
    assert esc_c is False

    # Case D: 35 mph + 40,001 lb -> Severe
    _, _, _, base_d, final_d, esc_d, _, rules_d, _ = evaluate_checkpoint_risk(
        wind_mph=35.0, rain_in_hr=0.0, snow_in_hr=0.0, load_weight_lbs=40_001.0
    )
    assert base_d == RiskLevel.HIGH
    assert final_d == RiskLevel.SEVERE
    assert esc_d is True
    assert any(r.code == "LOAD_WIND_35_44_OVER_40K" for r in rules_d)

    # Case E: >= 55 mph -> No Travel for any load (even 0 lb)
    _, _, _, base_e, final_e, esc_e, _, rules_e, _ = evaluate_checkpoint_risk(
        wind_mph=55.0, rain_in_hr=0.0, snow_in_hr=0.0, load_weight_lbs=0.0
    )
    assert base_e == RiskLevel.NO_TRAVEL
    assert final_e == RiskLevel.NO_TRAVEL
    assert esc_e is False
    assert any(r.code == "WIND_55_PLUS_NO_TRAVEL" for r in rules_e)

    # Case F: Monotonic non-downgrade when Rain is already No Travel
    _, _, _, base_f, final_f, esc_f, dom_f, _, _ = evaluate_checkpoint_risk(
        wind_mph=38.0, rain_in_hr=1.20, snow_in_hr=0.0, load_weight_lbs=45_000.0
    )
    assert base_f == RiskLevel.NO_TRAVEL
    assert final_f == RiskLevel.NO_TRAVEL
    assert esc_f is False
    assert dom_f == "RAIN"


def test_invalid_load_weight_rejected() -> None:
    with pytest.raises(DomainValidationError) as exc_info:
        evaluate_checkpoint_risk(10.0, 0.0, 0.0, load_weight_lbs=-10.0)
    assert exc_info.value.code == "INVALID_LOAD_WEIGHT"


def test_crosswind_and_freezing_precip_advisories() -> None:
    from datetime import UTC, datetime, timedelta

    from domain.models import HourlyWeatherSeries, RawRouteData
    from domain.risk_engine import evaluate_route

    t0 = datetime(2026, 12, 17, 12, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=3)
    raw = RawRouteData(
        coords=((41.14, -104.82), (41.14, -105.82)),  # due West (~270 deg)
        distance_meters=85_000.0,
        duration_seconds=3600.0,
        source="api_primary",
        summary_name="I-80 W",
    )
    # North wind (0 deg / 360 deg) hits Westbound truck (~270 deg) at ~90 deg pure crosswind
    series = HourlyWeatherSeries(
        timestamps_utc=(t0, t1),
        wind_mph=(40.0, 40.0),
        wind_gust_mph=(50.0, 50.0),
        rain_in_hr=(0.05, 0.05),
        snow_in_hr=(0.0, 0.0),
        wind_direction_deg=(355.0, 5.0),
        temperature_f=(30.0, 30.0),
        visibility_miles=(2.5, 2.5),
    )
    eval_res = evaluate_route(
        route_id="route_1",
        label="I-80 W",
        raw=raw,
        departure_utc=t0,
        load_weight_lbs=35_000.0,
        interval_miles=25,
        grid_nodes=[(41.14, -104.82), (41.14, -105.82)],
        grid_series=[series, series],
    )
    cp0 = eval_res.checkpoints[0]
    assert cp0.weather.wind_compass == "N"
    assert cp0.crosswind_mph is not None and cp0.crosswind_mph >= 38.0
    assert cp0.freezing_precip_risk is True
    rule_codes = {r.code for r in cp0.triggered_rules}
    assert "FREEZING_PRECIP_ADVISORY" in rule_codes
    assert "CROSSWIND_EXPOSURE" in rule_codes

    # Geometry-only fallback still generates ordered navigation steps with bearings and risk
    assert len(eval_res.navigation_steps) >= 2
    assert eval_res.navigation_steps[0].maneuver == "depart"
    assert eval_res.navigation_steps[-1].maneuver == "arrive"
    assert 250.0 <= eval_res.navigation_steps[0].bearing_deg <= 290.0
    assert eval_res.navigation_steps[0].wind_mph == 40.0

    # Anchor-based navigation steps (TomTom guidance instructions)
    from domain.models import InstructionAnchor

    anchored_raw = RawRouteData(
        coords=((41.14, -104.82), (41.14, -105.32), (41.50, -105.32)),
        distance_meters=90_000.0,
        duration_seconds=4200.0,
        source="api_primary",
        summary_name="I-80 W",
        instruction_anchors=(
            InstructionAnchor(
                point_index=0,
                route_offset_meters=0.0,
                travel_time_seconds=0.0,
                road_name="I-80 W",
                maneuver="DEPART",
                instruction="Depart West on I-80 W",
            ),
            InstructionAnchor(
                point_index=1,
                route_offset_meters=42_000.0,
                travel_time_seconds=1800.0,
                road_name="US-30 N",
                maneuver="TURN_RIGHT",
                instruction="Turn right onto US-30 N",
            ),
            InstructionAnchor(
                point_index=2,
                route_offset_meters=90_000.0,
                travel_time_seconds=4200.0,
                road_name="US-30 N",
                maneuver="ARRIVE",
                instruction="Arrive at Laramie",
            ),
        ),
    )
    anchored_eval = evaluate_route(
        route_id="route_2",
        label="I-80 W / US-30 N",
        raw=anchored_raw,
        departure_utc=t0,
        load_weight_lbs=35_000.0,
        interval_miles=25,
        grid_nodes=[(41.14, -104.82), (41.50, -105.32)],
        grid_series=[series, series],
    )
    assert [s.maneuver for s in anchored_eval.navigation_steps] == [
        "depart",
        "turn_right",
        "arrive",
    ]
    assert anchored_eval.navigation_steps[1].instruction == "Turn right onto US-30 N"
    assert anchored_eval.navigation_steps[1].distance_miles > 25.0
