"""Shared pytest configuration and deterministic weather/route builders."""

from __future__ import annotations

import os
from datetime import UTC, datetime, timedelta

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings.dev")

from domain.models import HourlyWeatherSeries


def make_constant_series(
    start_utc: datetime,
    hours: int = 72,
    wind_mph: float = 10.0,
    wind_gust_mph: float = 15.0,
    rain_in_hr: float = 0.0,
    snow_in_hr: float = 0.0,
) -> HourlyWeatherSeries:
    """Create a deterministic hourly weather series for tests."""
    ts = tuple(start_utc.astimezone(UTC) + timedelta(hours=h) for h in range(hours))
    return HourlyWeatherSeries(
        timestamps_utc=ts,
        wind_mph=(wind_mph,) * hours,
        wind_gust_mph=(wind_gust_mph,) * hours,
        rain_in_hr=(rain_in_hr,) * hours,
        snow_in_hr=(snow_in_hr,) * hours,
    )
