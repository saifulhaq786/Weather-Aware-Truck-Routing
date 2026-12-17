"""Open-Meteo bulk multi-coordinate hourly forecast adapter."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime
from typing import Any

import httpx
from django.conf import settings
from domain.models import HourlyWeatherSeries
from domain.weather_interp import normalize_open_meteo_hourly

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry

MAX_COORDS_PER_CHUNK = 85


def _parse_utc_timestamps(raw_times: list[str]) -> tuple[datetime, ...]:
    parsed: list[datetime] = []
    for item in raw_times:
        dt = datetime.fromisoformat(item)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        else:
            dt = dt.astimezone(UTC)
        parsed.append(dt)
    return tuple(parsed)


class OpenMeteoWeatherProvider:
    """Primary bulk hourly weather provider via POST /v1/forecast."""

    name = "open_meteo"

    def __init__(self, base_url: str | None = None, api_key: str | None = None) -> None:
        self._base_url = (
            base_url if base_url is not None else settings.OPEN_METEO_BASE_URL
        ).strip()
        self._api_key = (api_key if api_key is not None else settings.OPEN_METEO_API_KEY).strip()

    async def _post_chunk(
        self,
        chunk: list[tuple[float, float]],
        forecast_days: int,
        past_days: int,
    ) -> list[HourlyWeatherSeries]:
        client = get_http_client()
        payload: dict[str, Any] = {
            "latitude": [round(lat, 4) for lat, _ in chunk],
            "longitude": [round(lng, 4) for _, lng in chunk],
            "hourly": [
                "wind_speed_10m",
                "wind_gusts_10m",
                "wind_direction_10m",
                "rain",
                "showers",
                "snowfall",
                "temperature_2m",
                "visibility",
            ],
            "wind_speed_unit": "ms",
            "precipitation_unit": "mm",
            "temperature_unit": "celsius",
            "timezone": ["GMT"] * len(chunk),
            "past_days": past_days,
            "forecast_days": max(1, min(16, forecast_days)),
        }
        if self._api_key:
            payload["apikey"] = self._api_key

        async def _call() -> Any:
            resp = await client.post(self._base_url, json=payload, timeout=8.5)
            if resp.status_code == 429:
                reason = "Open-Meteo daily API rate limit reached."
                try:
                    err_body = resp.json()
                    if isinstance(err_body, dict) and isinstance(err_body.get("reason"), str):
                        reason = err_body["reason"]
                except ValueError:
                    reason = resp.text[:200] or reason
                raise ProviderError("UPSTREAM_WEATHER_RATE_LIMIT", reason, 502)
            resp.raise_for_status()
            return resp.json()

        try:
            raw_json = await with_transient_retry(_call)
        except ProviderError:
            raise
        except httpx.HTTPStatusError as exc:
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR",
                f"Open-Meteo returned HTTP {exc.response.status_code}.",
                502,
            ) from exc
        # Open-Meteo returns a single dict when len == 1 and a list when len >= 2.
        items = raw_json if isinstance(raw_json, list) else [raw_json]
        if len(items) != len(chunk):
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR",
                f"Open-Meteo returned {len(items)} locations for {len(chunk)} requested.",
                502,
            )

        out: list[HourlyWeatherSeries] = []
        for entry in items:
            if not isinstance(entry, dict):
                raise ProviderError("UPSTREAM_WEATHER_ERROR", "Invalid Open-Meteo entry.", 502)
            hourly = entry.get("hourly")
            hourly_units = entry.get("hourly_units")
            if not isinstance(hourly, dict) or not isinstance(hourly_units, dict):
                raise ProviderError(
                    "UPSTREAM_WEATHER_ERROR", "Missing hourly data in Open-Meteo.", 502
                )
            times_raw = hourly.get("time")
            if not isinstance(times_raw, list) or not times_raw:
                raise ProviderError(
                    "UPSTREAM_WEATHER_ERROR", "Empty hourly.time in Open-Meteo.", 502
                )
            timestamps = _parse_utc_timestamps([str(t) for t in times_raw])
            out.append(normalize_open_meteo_hourly(timestamps, hourly, hourly_units))
        return out

    async def fetch_hourly_batch(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int,
        past_days: int = 1,
    ) -> list[HourlyWeatherSeries]:
        if not coords:
            return []
        chunks = [
            coords[i : i + MAX_COORDS_PER_CHUNK]
            for i in range(0, len(coords), MAX_COORDS_PER_CHUNK)
        ]
        try:
            results = await asyncio.gather(
                *(self._post_chunk(chunk, forecast_days, past_days) for chunk in chunks)
            )
        except ProviderError:
            raise
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR", f"Open-Meteo batch request failed: {exc}", 502
            ) from exc

        merged: list[HourlyWeatherSeries] = []
        for part in results:
            merged.extend(part)
        return merged
