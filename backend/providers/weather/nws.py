"""NOAA / NWS api.weather.gov fallback adapter for deduplicated corridor grid cells."""

from __future__ import annotations

import asyncio
import math
import re
from datetime import UTC, datetime, timedelta
from typing import Any

from django.conf import settings
from domain.models import HourlyWeatherSeries
from domain.weather_interp import convert_rain_to_in_hr, convert_snow_to_in_hr, convert_wind_to_mph

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry
from providers.resilience import ResilientCache

_DURATION_RE = re.compile(r"^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?$")
MAX_NWS_REPRESENTATIVE_NODES = 35
POINTS_CACHE_TTL_SECONDS = 30 * 86400


def _parse_iso_duration_hours(dur_str: str) -> int:
    match = _DURATION_RE.match(dur_str.strip())
    if not match:
        return 1
    days = int(match.group(1) or 0)
    hours = int(match.group(2) or 0)
    mins = int(match.group(3) or 0)
    total_h = days * 24 + hours + (1 if mins >= 30 else 0)
    return max(1, total_h)


def _expand_nws_series(
    values: list[dict[str, Any]],
    unit_id: str,
    kind: str,
    hourly_index: dict[datetime, int],
    target: list[float],
) -> None:
    for entry in values:
        valid_time = entry.get("validTime")
        raw_val = entry.get("value")
        if not isinstance(valid_time, str) or raw_val is None or "/" not in valid_time:
            continue
        start_str, dur_str = valid_time.split("/", 1)
        start_dt = (
            datetime.fromisoformat(start_str)
            .astimezone(UTC)
            .replace(minute=0, second=0, microsecond=0)
        )
        span_h = _parse_iso_duration_hours(dur_str)

        val = float(raw_val)
        if kind == "wind":
            unit = "km/h" if "km_h" in unit_id else ("m/s" if "m_s" in unit_id else "kn")
            converted = convert_wind_to_mph(val, unit)
        elif kind == "rain":
            unit = "m" if unit_id.endswith(":m") else "mm"
            converted = round(convert_rain_to_in_hr(val, unit) / span_h, 6)
        else:
            unit = "m" if unit_id.endswith(":m") else ("cm" if "cm" in unit_id else "mm")
            converted = round(convert_snow_to_in_hr(val, unit) / span_h, 6)

        for h in range(span_h):
            slot = start_dt + timedelta(hours=h)
            idx = hourly_index.get(slot)
            if idx is not None:
                target[idx] = max(target[idx], converted)


class NwsWeatherProvider:
    """US public-domain NOAA/NWS gridpoints weather fallback."""

    name = "nws_fallback"

    def __init__(self, cache: ResilientCache | None = None, user_agent: str | None = None) -> None:
        self._cache = cache
        self._user_agent = (
            user_agent if user_agent is not None else settings.NWS_USER_AGENT
        ).strip()

    async def _resolve_gridpoint(self, lat: float, lng: float) -> tuple[str, int, int] | None:
        key = f"nws:pt:{lat:.3f}:{lng:.3f}"
        if self._cache is not None:
            cached = await self._cache.get_json(key)
            if isinstance(cached, list) and len(cached) == 3:
                return str(cached[0]), int(cached[1]), int(cached[2])

        client = get_http_client()
        headers = {"User-Agent": self._user_agent, "Accept": "application/geo+json"}

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                f"https://api.weather.gov/points/{lat:.4f},{lng:.4f}",
                headers=headers,
                timeout=4.5,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_WEATHER_ERROR", "Invalid NWS /points payload.", 502)
            return payload

        try:
            data = await with_transient_retry(_call)
            props = data.get("properties")
            if not isinstance(props, dict):
                return None
            wfo = str(props["gridId"])
            gx = int(props["gridX"])
            gy = int(props["gridY"])
        except Exception:
            return None

        if self._cache is not None:
            await self._cache.set_json(key, [wfo, gx, gy], POINTS_CACHE_TTL_SECONDS)
        return wfo, gx, gy

    async def _fetch_gridpoint_series(
        self, wfo: str, gx: int, gy: int, base_hour: datetime, total_hours: int
    ) -> HourlyWeatherSeries:
        client = get_http_client()
        headers = {"User-Agent": self._user_agent, "Accept": "application/geo+json"}

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                f"https://api.weather.gov/gridpoints/{wfo}/{gx},{gy}",
                headers=headers,
                timeout=6.0,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_WEATHER_ERROR", "Invalid NWS gridpoint payload.", 502)
            return payload

        data = await with_transient_retry(_call)
        props = data.get("properties")
        if not isinstance(props, dict):
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR", "Missing properties in NWS gridpoints.", 502
            )

        timestamps = tuple(base_hour + timedelta(hours=h) for h in range(total_hours))
        hourly_index = {ts: i for i, ts in enumerate(timestamps)}
        wind_arr = [0.0] * total_hours
        gust_arr = [0.0] * total_hours
        rain_arr = [0.0] * total_hours
        snow_arr = [0.0] * total_hours

        for field_name, kind, target in (
            ("windSpeed", "wind", wind_arr),
            ("windGust", "wind", gust_arr),
            ("quantitativePrecipitation", "rain", rain_arr),
            ("snowfallAmount", "snow", snow_arr),
        ):
            section = props.get(field_name)
            if isinstance(section, dict) and isinstance(section.get("values"), list):
                _expand_nws_series(
                    section["values"], str(section.get("uom", "")), kind, hourly_index, target
                )

        return HourlyWeatherSeries(
            timestamps_utc=timestamps,
            wind_mph=tuple(wind_arr),
            wind_gust_mph=tuple(gust_arr),
            rain_in_hr=tuple(rain_arr),
            snow_in_hr=tuple(snow_arr),
            wind_semantics="instantaneous",
            precip_semantics="following_hour_sum",
            snow_source_type="direct_depth",
        )

    async def fetch_hourly_batch(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int,
        past_days: int = 1,
    ) -> list[HourlyWeatherSeries]:
        if not coords:
            return []

        stride = max(1, math.ceil(len(coords) / MAX_NWS_REPRESENTATIVE_NODES))
        sample_coords = coords[::stride]

        sem = asyncio.Semaphore(8)

        async def _bounded_pt(lat: float, lng: float) -> tuple[str, int, int] | None:
            async with sem:
                return await self._resolve_gridpoint(lat, lng)

        resolved_pts = await asyncio.gather(*(_bounded_pt(lat, lng) for lat, lng in sample_coords))
        unique_cells: dict[tuple[str, int, int], tuple[float, float]] = {}
        for coord, cell in zip(sample_coords, resolved_pts, strict=True):
            if cell is not None and cell not in unique_cells:
                unique_cells[cell] = coord

        if not unique_cells:
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR", "NOAA/NWS could not resolve corridor cells.", 502
            )

        base_hour = datetime.now(UTC).replace(minute=0, second=0, microsecond=0) - timedelta(
            days=past_days
        )
        total_hours = (past_days + min(7, forecast_days)) * 24

        async def _bounded_grid(
            cell: tuple[str, int, int],
        ) -> tuple[tuple[str, int, int], HourlyWeatherSeries | None]:
            async with sem:
                try:
                    series = await self._fetch_gridpoint_series(
                        cell[0], cell[1], cell[2], base_hour, total_hours
                    )
                    return cell, series
                except Exception:
                    return cell, None

        grid_results = await asyncio.gather(*(_bounded_grid(c) for c in unique_cells))
        cell_coords_and_series: list[tuple[tuple[float, float], HourlyWeatherSeries]] = []
        for cell, series in grid_results:
            if series is not None:
                cell_coords_and_series.append((unique_cells[cell], series))

        if not cell_coords_and_series:
            raise ProviderError("UPSTREAM_WEATHER_ERROR", "NOAA/NWS gridpoints unavailable.", 502)

        # Map each original coordinate to nearest available NWS cell
        out: list[HourlyWeatherSeries] = []
        for lat, lng in coords:
            best_series = min(
                cell_coords_and_series,
                key=lambda item: (item[0][0] - lat) ** 2 + (item[0][1] - lng) ** 2,
            )[1]
            out.append(best_series)
        return out

    async def fetch_active_alerts(
        self,
        coords: list[tuple[float, float]],
    ) -> list[dict[str, str | None]]:
        """Fetch active NOAA/NWS weather alerts along US route probes safely (non-blocking)."""
        us_coords = [
            (lat, lng) for lat, lng in coords if 18.0 <= lat <= 72.0 and -172.0 <= lng <= -65.0
        ]
        if not us_coords:
            return []

        stride = max(1, len(us_coords) // 4)
        sample_pts = us_coords[::stride][:4]
        client = get_http_client()
        headers = {"User-Agent": self._user_agent, "Accept": "application/geo+json"}

        async def _fetch_point(lat: float, lng: float) -> list[dict[str, str | None]]:
            cache_key = f"nws_alerts:v1:{lat:.2f},{lng:.2f}"
            if self._cache is not None:
                cached = await self._cache.get_json(cache_key)
                if isinstance(cached, list):
                    return [item for item in cached if isinstance(item, dict)]

            try:
                resp = await client.get(
                    "https://api.weather.gov/alerts/active",
                    params={"point": f"{lat:.4f},{lng:.4f}"},
                    headers=headers,
                    timeout=2.5,
                )
                resp.raise_for_status()
                payload = resp.json()
            except Exception:
                return []

            features = payload.get("features") if isinstance(payload, dict) else None
            if not isinstance(features, list):
                return []

            parsed: list[dict[str, str | None]] = []
            for feat in features:
                if not isinstance(feat, dict):
                    continue
                props = feat.get("properties")
                if not isinstance(props, dict):
                    continue
                alert_id = str(props.get("id") or feat.get("id") or "")
                event = str(props.get("event") or "Weather Advisory")
                if not alert_id:
                    alert_id = f"{event}:{lat:.2f},{lng:.2f}"
                parsed.append(
                    {
                        "id": alert_id,
                        "event": event,
                        "severity": str(props.get("severity") or "Moderate"),
                        "urgency": str(props.get("urgency") or "Expected"),
                        "headline": str(props.get("headline") or event),
                        "area_desc": str(props.get("areaDesc") or ""),
                        "expires_utc": str(props["expires"]) if props.get("expires") else None,
                    }
                )

            if self._cache is not None:
                await self._cache.set_json(cache_key, parsed, 300)
            return parsed

        batches = await asyncio.gather(*(_fetch_point(lat, lng) for lat, lng in sample_pts))
        severity_rank = {"Extreme": 0, "Severe": 1, "Moderate": 2, "Minor": 3, "Unknown": 4}
        deduped: dict[str, dict[str, str | None]] = {}
        for batch in batches:
            for item in batch:
                aid = str(item.get("id") or "")
                if aid and aid not in deduped:
                    deduped[aid] = item

        ordered = sorted(
            deduped.values(),
            key=lambda item: (
                severity_rank.get(str(item.get("severity")), 4),
                str(item.get("event")),
            ),
        )
        return ordered[:10]
