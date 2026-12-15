"""Unit conversion, IEEE-754 ULP guards, temporal interpolation, and adaptive grid tests (GT-03, GT-05)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta

from domain.models import HourlyWeatherSeries, RiskLevel
from domain.risk_engine import classify_rain, classify_snow, classify_wind, evaluate_checkpoint_risk
from domain.weather_interp import (
    build_adaptive_weather_grid,
    convert_wind_to_mph,
    idw_sample_checkpoint_weather,
    normalize_open_meteo_hourly,
    sample_weather_at,
)


def test_gt03_open_meteo_units_and_ieee754_guard() -> None:
    t0 = datetime(2026, 12, 15, 14, 0, tzinfo=UTC)
    # 20.1168 m/s == exact 45.0 mph (naive IEEE-754 gives 45.00000000000001)
    assert convert_wind_to_mph(20.1168, "m/s") == 45.0

    series = normalize_open_meteo_hourly(
        timestamps_utc=(t0,),
        hourly={
            "wind_speed_10m": [20.1168],
            "wind_gusts_10m": [24.5872],  # exact 55.0 mph
            "rain": [4.0],
            "showers": [2.35],  # total 6.35 mm -> 0.25 in/hr
            "snowfall": [5.08],  # 5.08 cm -> 2.0 in/hr
        },
        hourly_units={
            "wind_speed_10m": "m/s",
            "wind_gusts_10m": "m/s",
            "rain": "mm",
            "showers": "mm",
            "snowfall": "cm",
        },
    )
    sample = sample_weather_at(series, t0)
    assert sample.wind_mph == 45.0
    assert sample.wind_gust_mph == 55.0
    assert sample.rain_in_hr == 0.25
    assert sample.snow_in_hr == 2.0
    assert classify_wind(sample.wind_mph) == RiskLevel.SEVERE
    assert classify_rain(sample.rain_in_hr) == RiskLevel.HIGH
    assert classify_snow(sample.snow_in_hr) == RiskLevel.SEVERE

    _, _, _, _, final_risk, _, _, rules, gust_adv = evaluate_checkpoint_risk(
        wind_mph=sample.wind_mph,
        rain_in_hr=sample.rain_in_hr,
        snow_in_hr=sample.snow_in_hr,
        load_weight_lbs=20_000.0,
        wind_gust_mph=sample.wind_gust_mph,
    )
    assert final_risk == RiskLevel.SEVERE  # Gust 55 mph is non-escalating advisory
    assert gust_adv is True
    assert any(r.code == "WIND_GUST_ADVISORY" for r in rules)


def test_gt05_hybrid_temporal_interpolation() -> None:
    t0 = datetime(2026, 12, 15, 14, 0, tzinfo=UTC)
    t1 = t0 + timedelta(hours=1)
    series = HourlyWeatherSeries(
        timestamps_utc=(t0, t1),
        wind_mph=(20.0, 40.0),
        wind_gust_mph=(25.0, 50.0),
        rain_in_hr=(0.05, 0.60),
        snow_in_hr=(0.0, 1.2),
        wind_semantics="instantaneous",
        precip_semantics="preceding_hour_sum",
    )

    mid = t0 + timedelta(minutes=30)
    sample = sample_weather_at(series, mid)
    assert sample.wind_mph == 30.0  # linear interp between 20 and 40
    assert sample.rain_in_hr == 0.60  # active [14:00, 15:00) bucket at t1
    assert sample.snow_in_hr == 1.2

    beyond = sample_weather_at(series, t1 + timedelta(hours=2))
    assert beyond.status == "beyond_horizon"


def test_adaptive_weather_grid_respects_forecast_days_weight() -> None:
    # Dense corridor of 1,500 points across continental US
    pts = [(35.0 + (i % 30) * 0.4, -120.0 + (i // 30) * 0.8) for i in range(1500)]
    step_7d, nodes_7d = build_adaptive_weather_grid(pts, forecast_days=7, base_max_nodes=280)
    assert len(nodes_7d) <= 280
    assert step_7d >= 0.10

    step_14d, nodes_14d = build_adaptive_weather_grid(pts, forecast_days=14, base_max_nodes=280)
    assert len(nodes_14d) <= 140
    assert step_14d >= step_7d


def test_idw_exact_match_and_interpolation() -> None:
    t0 = datetime(2026, 12, 15, 14, 0, tzinfo=UTC)
    nodes = [(41.0, -105.0), (41.0, -104.0)]
    s1 = HourlyWeatherSeries((t0,), (50.0,), (60.0,), (0.0,), (0.0,))
    s2 = HourlyWeatherSeries((t0,), (10.0,), (15.0,), (0.0,), (0.0,))

    exact = idw_sample_checkpoint_weather(41.0, -105.0, t0, nodes, [s1, s2])
    assert exact.wind_mph == 50.0

    midpoint = idw_sample_checkpoint_weather(41.0, -104.5, t0, nodes, [s1, s2])
    assert abs(midpoint.wind_mph - 30.0) < 0.2
