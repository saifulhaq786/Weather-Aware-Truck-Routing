"""Global MET Norway (Locationforecast 2.0) public-domain weather fallback."""

from __future__ import annotations

import asyncio
import logging
import math
from datetime import UTC, datetime, timedelta
from typing import Any

from domain.models import HourlyWeatherSeries
from domain.weather_interp import (
    convert_rain_to_in_hr,
    convert_snow_to_in_hr,
    convert_temp_to_f,
    convert_wind_to_mph,
)

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry
from providers.resilience import ResilientCache

MAX_METNO_REPRESENTATIVE_NODES = 18
METNO_POINT_TTL_SECONDS = 30 * 60
_METNO_USER_AGENT = (
    "SpotterTruckRouting/1.0 (https://weather-aware-truck-routing.itsaifulhaq.workers.dev)"
)
logger = logging.getLogger(__name__)


def _interp_angle_deg(a: float, b: float, alpha: float) -> float:
    ar = math.radians(a)
    br = math.radians(b)
    x = (1.0 - alpha) * math.cos(ar) + alpha * math.cos(br)
    y = (1.0 - alpha) * math.sin(ar) + alpha * math.sin(br)
    return round(math.degrees(math.atan2(y, x)) % 360.0, 1)


def _parse_metno_series(
    payload: dict[str, Any], base_hour: datetime, total_hours: int
) -> HourlyWeatherSeries:
    props = payload.get("properties")
    if not isinstance(props, dict):
        raise ProviderError("UPSTREAM_WEATHER_ERROR", "Missing properties in MET.no payload.", 502)
    ts_list = props.get("timeseries")
    if not isinstance(ts_list, list) or not ts_list:
        raise ProviderError("UPSTREAM_WEATHER_ERROR", "Empty timeseries in MET.no payload.", 502)

    samples: list[tuple[datetime, float, float, float, float, float, float]] = []
    for entry in ts_list:
        if not isinstance(entry, dict):
            continue
        raw_t = entry.get("time")
        data = entry.get("data")
        if not isinstance(raw_t, str) or not isinstance(data, dict):
            continue
        instant = data.get("instant")
        details = instant.get("details") if isinstance(instant, dict) else None
        if not isinstance(details, dict):
            continue

        dt = datetime.fromisoformat(raw_t.replace("Z", "+00:00")).astimezone(UTC)
        wind_ms = max(0.0, float(details.get("wind_speed") or 0.0))
        wind_mph = convert_wind_to_mph(wind_ms, "m/s")
        gust_ms = details.get("wind_speed_of_gust")
        gust_mph = (
            convert_wind_to_mph(max(wind_ms, float(gust_ms)), "m/s")
            if gust_ms is not None
            else round(wind_mph * 1.35, 3)
        )
        wind_dir = float(details.get("wind_from_direction") or 0.0) % 360.0
        temp_c = float(details.get("air_temperature") or 10.0)
        temp_f = convert_temp_to_f(temp_c, "°C")

        rain_in_hr = 0.0
        snow_in_hr = 0.0
        next_1h = data.get("next_1_hours")
        next_6h = data.get("next_6_hours")
        precip_mm_hr = 0.0
        symbol_code = ""
        if isinstance(next_1h, dict):
            d1 = next_1h.get("details")
            s1 = next_1h.get("summary")
            if isinstance(d1, dict) and d1.get("precipitation_amount") is not None:
                precip_mm_hr = max(0.0, float(d1["precipitation_amount"]))
            if isinstance(s1, dict):
                symbol_code = str(s1.get("symbol_code") or "").lower()
        elif isinstance(next_6h, dict):
            d6 = next_6h.get("details")
            s6 = next_6h.get("summary")
            if isinstance(d6, dict) and d6.get("precipitation_amount") is not None:
                precip_mm_hr = max(0.0, float(d6["precipitation_amount"])) / 6.0
            if isinstance(s6, dict):
                symbol_code = str(s6.get("symbol_code") or "").lower()

        if precip_mm_hr > 0.0:
            if "snow" in symbol_code or "sleet" in symbol_code or temp_c <= 1.0:
                snow_in_hr = convert_snow_to_in_hr(precip_mm_hr, "mm", snow_to_liquid_ratio=10.0)
            else:
                rain_in_hr = convert_rain_to_in_hr(precip_mm_hr, "mm")

        samples.append((dt, wind_mph, gust_mph, wind_dir, temp_f, rain_in_hr, snow_in_hr))

    if not samples:
        raise ProviderError("UPSTREAM_WEATHER_ERROR", "No usable timesteps in MET.no payload.", 502)

    samples.sort(key=lambda item: item[0])
    timestamps = tuple(base_hour + timedelta(hours=h) for h in range(total_hours))
    wind_arr: list[float] = []
    gust_arr: list[float] = []
    dir_arr: list[float] = []
    temp_arr: list[float] = []
    rain_arr: list[float] = []
    snow_arr: list[float] = []
    vis_arr: list[float] = []

    j = 0
    last_idx = len(samples) - 1
    for target in timestamps:
        while j < last_idx and samples[j + 1][0] <= target:
            j += 1
        s0 = samples[j]
        if target <= s0[0] or j == last_idx:
            w, g, d, tf, r, sn = s0[1], s0[2], s0[3], s0[4], s0[5], s0[6]
        else:
            s1 = samples[j + 1]
            span = max(1.0, (s1[0] - s0[0]).total_seconds())
            alpha = max(0.0, min(1.0, (target - s0[0]).total_seconds() / span))
            w = round((1.0 - alpha) * s0[1] + alpha * s1[1], 3)
            g = round((1.0 - alpha) * s0[2] + alpha * s1[2], 3)
            d = _interp_angle_deg(s0[3], s1[3], alpha)
            tf = round((1.0 - alpha) * s0[4] + alpha * s1[4], 1)
            r = round((1.0 - alpha) * s0[5] + alpha * s1[5], 6)
            sn = round((1.0 - alpha) * s0[6] + alpha * s1[6], 6)

        wind_arr.append(w)
        gust_arr.append(max(w, g))
        dir_arr.append(d)
        temp_arr.append(tf)
        rain_arr.append(r)
        snow_arr.append(sn)
        vis_arr.append(2.5 if sn >= 0.5 or r >= 0.25 else 10.0)

    return HourlyWeatherSeries(
        timestamps_utc=timestamps,
        wind_mph=tuple(wind_arr),
        wind_gust_mph=tuple(gust_arr),
        rain_in_hr=tuple(rain_arr),
        snow_in_hr=tuple(snow_arr),
        wind_semantics="instantaneous",
        precip_semantics="following_hour_sum",
        snow_source_type="swe_estimated",
        wind_direction_deg=tuple(dir_arr),
        temperature_f=tuple(temp_arr),
        visibility_miles=tuple(vis_arr),
    )


class MetNoWeatherProvider:
    """Global public-domain MET Norway fallback adapter (worldwide coverage, no API key)."""

    name = "met_no_fallback"

    def __init__(self, cache: ResilientCache | None = None) -> None:
        self._cache = cache

    async def _fetch_point(
        self, lat: float, lng: float, base_hour: datetime, total_hours: int
    ) -> HourlyWeatherSeries | None:
        cache_key = f"metno:v1:{lat:.2f}:{lng:.2f}"
        if self._cache is not None:
            cached = await self._cache.get_json(cache_key)
            if isinstance(cached, dict) and "properties" in cached:
                try:
                    return _parse_metno_series(cached, base_hour, total_hours)
                except (KeyError, ValueError, TypeError, ProviderError) as exc:
                    logger.debug("Re-fetching corrupted cached MET.no point %s: %s", cache_key, exc)

        client = get_http_client()
        headers = {"User-Agent": _METNO_USER_AGENT, "Accept": "application/json"}

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                "https://api.met.no/weatherapi/locationforecast/2.0/compact",
                params={"lat": f"{lat:.4f}", "lon": f"{lng:.4f}"},
                headers=headers,
                timeout=6.0,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_WEATHER_ERROR", "Invalid MET.no JSON.", 502)
            return payload

        try:
            data = await with_transient_retry(_call)
            series = _parse_metno_series(data, base_hour, total_hours)
        except Exception:
            return None

        if self._cache is not None:
            await self._cache.set_json(cache_key, data, METNO_POINT_TTL_SECONDS)
        return series

    async def fetch_hourly_batch(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int,
        past_days: int = 1,
    ) -> list[HourlyWeatherSeries]:
        if not coords:
            return []

        stride = max(1, math.ceil(len(coords) / MAX_METNO_REPRESENTATIVE_NODES))
        sample_coords = coords[::stride]
        base_hour = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(
            days=past_days
        )
        total_hours = (past_days + max(3, min(9, forecast_days))) * 24

        sem = asyncio.Semaphore(6)

        async def _bounded_fetch(
            lat: float, lng: float
        ) -> tuple[tuple[float, float], HourlyWeatherSeries | None]:
            async with sem:
                return (lat, lng), await self._fetch_point(lat, lng, base_hour, total_hours)

        results = await asyncio.gather(*(_bounded_fetch(lat, lng) for lat, lng in sample_coords))
        resolved = [(pt, s) for pt, s in results if s is not None]
        if not resolved:
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR", "MET Norway forecast service unavailable.", 502
            )

        out: list[HourlyWeatherSeries] = []
        for lat, lng in coords:
            nearest = min(
                resolved,
                key=lambda item: (item[0][0] - lat) ** 2 + (item[0][1] - lng) ** 2,
            )[1]
            out.append(nearest)
        return out
