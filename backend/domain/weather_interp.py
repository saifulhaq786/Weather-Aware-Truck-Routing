"""Weather unit normalization, adaptive spatial snapping, IDW, and temporal parity."""

from __future__ import annotations

import math
from bisect import bisect_right
from datetime import datetime, timedelta

import numpy as np

from domain.models import HourlyWeatherSeries, WeatherSample, WeatherStatus

GRID_STEPS_DEG = (0.10, 0.14, 0.18, 0.22, 0.28, 0.35)


def convert_wind_to_mph(value: float, unit: str) -> float:
    """Convert wind speed from m/s, km/h, kn, or mph into mph with IEEE-754 ULP guard."""
    clean = max(0.0, float(value))
    u = unit.strip().lower()
    if u in {"m/s", "ms", "mps"}:
        mph = clean * 3600.0 / 1609.344
    elif u in {"km/h", "kmh", "kph"}:
        mph = clean * 1000.0 / 1609.344
    elif u in {"kn", "kt", "kts", "knots"}:
        mph = clean * 1852.0 / 1609.344
    elif u in {"mph", "mp/h", "mi/h"}:
        mph = clean
    else:
        raise ValueError(f"Unsupported wind unit: {unit!r}")
    return round(max(0.0, mph), 6)


def convert_rain_to_in_hr(value: float, unit: str) -> float:
    """Convert liquid rain rate from mm, m, cm, or inch into in/hr."""
    clean = max(0.0, float(value))
    u = unit.strip().lower()
    if u in {"mm", "mm/h", "mm/hr"}:
        inches = clean / 25.4
    elif u in {"cm", "cm/h"}:
        inches = clean / 2.54
    elif u in {"m"}:
        inches = clean * 1000.0 / 25.4
    elif u in {"in", "inch", "in/h", "in/hr"}:
        inches = clean
    else:
        raise ValueError(f"Unsupported rain unit: {unit!r}")
    return round(max(0.0, inches), 6)


def convert_snow_to_in_hr(value: float, unit: str, snow_to_liquid_ratio: float = 10.0) -> float:
    """Convert snowfall physical depth (cm/m/in) or SWE (mm) into physical snow in/hr."""
    clean = max(0.0, float(value))
    u = unit.strip().lower()
    if u in {"cm", "cm/h"}:
        inches = clean / 2.54
    elif u in {"in", "inch", "in/h", "in/hr"}:
        inches = clean
    elif u in {"m"}:
        inches = clean * 100.0 / 2.54
    elif u in {"mm", "mm_swe"}:
        inches = (clean / 25.4) * snow_to_liquid_ratio
    else:
        raise ValueError(f"Unsupported snow unit: {unit!r}")
    return round(max(0.0, inches), 6)


def normalize_open_meteo_hourly(
    timestamps_utc: tuple[datetime, ...],
    hourly: dict[str, list[float | None]],
    hourly_units: dict[str, str],
) -> HourlyWeatherSeries:
    """Normalize one Open-Meteo location payload honoring explicit hourly_units."""
    wind_unit = hourly_units.get("wind_speed_10m", "m/s")
    gust_unit = hourly_units.get("wind_gusts_10m", wind_unit)
    rain_unit = hourly_units.get("rain", "mm")
    showers_unit = hourly_units.get("showers", rain_unit)
    snow_unit = hourly_units.get("snowfall", "cm")

    raw_wind = hourly.get("wind_speed_10m", [])
    raw_gust = hourly.get("wind_gusts_10m", [])
    raw_rain = hourly.get("rain", [])
    raw_showers = hourly.get("showers", [])
    raw_snow = hourly.get("snowfall", [])

    n = len(timestamps_utc)
    wind_mph: list[float] = []
    gust_mph: list[float] = []
    rain_in_hr: list[float] = []
    snow_in_hr: list[float] = []

    def _pick(arr: list[float | None], idx: int) -> float:
        if idx < len(arr):
            item = arr[idx]
            if item is not None:
                return float(item)
        return 0.0

    for i in range(n):
        w = _pick(raw_wind, i)
        g = _pick(raw_gust, i)
        r = _pick(raw_rain, i)
        sh = _pick(raw_showers, i)
        sn = _pick(raw_snow, i)

        wind_mph.append(convert_wind_to_mph(w, wind_unit))
        gust_mph.append(convert_wind_to_mph(g, gust_unit))
        rain_val = convert_rain_to_in_hr(r, rain_unit) + convert_rain_to_in_hr(sh, showers_unit)
        rain_in_hr.append(round(rain_val, 6))
        snow_in_hr.append(convert_snow_to_in_hr(sn, snow_unit))

    return HourlyWeatherSeries(
        timestamps_utc=timestamps_utc,
        wind_mph=tuple(wind_mph),
        wind_gust_mph=tuple(gust_mph),
        rain_in_hr=tuple(rain_in_hr),
        snow_in_hr=tuple(snow_in_hr),
        wind_semantics="instantaneous",
        precip_semantics="preceding_hour_sum",
        snow_source_type="direct_depth",
    )


def sample_weather_at(series: HourlyWeatherSeries, target_utc: datetime) -> WeatherSample:
    """Sample weather at target_utc using provider physical temporal semantics."""
    ts = series.timestamps_utc
    if not ts:
        return WeatherSample(0.0, 0.0, 0.0, 0.0, status="unavailable")

    if target_utc < ts[0]:
        status: WeatherStatus = (
            "beyond_horizon" if (ts[0] - target_utc) > timedelta(hours=1) else "ok"
        )
        return WeatherSample(
            wind_mph=series.wind_mph[0],
            wind_gust_mph=series.wind_gust_mph[0],
            rain_in_hr=series.rain_in_hr[0],
            snow_in_hr=series.snow_in_hr[0],
            status=status,
        )

    if target_utc >= ts[-1]:
        status = "beyond_horizon" if target_utc > ts[-1] else "ok"
        return WeatherSample(
            wind_mph=series.wind_mph[-1],
            wind_gust_mph=series.wind_gust_mph[-1],
            rain_in_hr=series.rain_in_hr[-1],
            snow_in_hr=series.snow_in_hr[-1],
            status=status,
        )

    i0 = max(0, min(len(ts) - 2, bisect_right(ts, target_utc) - 1))
    i1 = i0 + 1
    t0, t1 = ts[i0], ts[i1]
    span = (t1 - t0).total_seconds()
    alpha = (target_utc - t0).total_seconds() / span if span > 0.0 else 0.0
    alpha = max(0.0, min(1.0, alpha))

    # Wind is instantaneous at timestamp t -> linear interpolation
    wind_val = round((1.0 - alpha) * series.wind_mph[i0] + alpha * series.wind_mph[i1], 6)
    gust_val = round((1.0 - alpha) * series.wind_gust_mph[i0] + alpha * series.wind_gust_mph[i1], 6)

    # Precipitation follows series semantics
    if series.precip_semantics == "preceding_hour_sum":
        rain_val = series.rain_in_hr[i1]
        snow_val = series.snow_in_hr[i1]
    elif series.precip_semantics == "following_hour_sum":
        rain_val = series.rain_in_hr[i0]
        snow_val = series.snow_in_hr[i0]
    else:
        rain_val = round((1.0 - alpha) * series.rain_in_hr[i0] + alpha * series.rain_in_hr[i1], 6)
        snow_val = round((1.0 - alpha) * series.snow_in_hr[i0] + alpha * series.snow_in_hr[i1], 6)

    return WeatherSample(
        wind_mph=wind_val,
        wind_gust_mph=gust_val,
        rain_in_hr=rain_val,
        snow_in_hr=snow_val,
        status="ok",
    )


def build_adaptive_weather_grid(
    coords: list[tuple[float, float]],
    forecast_days: int = 7,
    base_max_nodes: int = 280,
) -> tuple[float, list[tuple[float, float]]]:
    """Snap coordinates onto an adaptive lat/lng grid respecting Open-Meteo weight caps."""
    if not coords:
        return GRID_STEPS_DEG[0], []

    effective_cap = max(32, math.floor(base_max_nodes / max(1.0, forecast_days / 7.0)))
    chosen_deg = GRID_STEPS_DEG[-1]
    unique_nodes: list[tuple[float, float]] = []

    for step_deg in GRID_STEPS_DEG:
        snapped: dict[tuple[float, float], None] = {}
        for lat, lng in coords:
            lat_q = round(round(lat / step_deg) * step_deg, 3)
            lng_q = round(round(lng / step_deg) * step_deg, 3)
            snapped[(lat_q, lng_q)] = None
        if len(snapped) <= effective_cap:
            chosen_deg = step_deg
            unique_nodes = list(snapped.keys())
            break
        chosen_deg = step_deg
        unique_nodes = list(snapped.keys())

    # If still above cap on ultra-wide multi-week trips, uniformly thin nodes deterministically.
    if len(unique_nodes) > effective_cap:
        stride = math.ceil(len(unique_nodes) / effective_cap)
        unique_nodes = unique_nodes[::stride]

    return chosen_deg, unique_nodes


def idw_interpolate_series_at_points(
    target_points: list[tuple[float, float]],
    grid_nodes: list[tuple[float, float]],
    grid_series: list[HourlyWeatherSeries],
    target_times_utc: tuple[datetime, ...],
    k_nearest: int = 4,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, list[bool]]:
    """Evaluate (wind, gust, rain, snow) at target_points x target_times using IDW (p=2, k=4).

    Returns 4 arrays of shape (len(target_points), len(target_times_utc)) plus beyond_horizon flags.
    """
    n_pts = len(target_points)
    n_times = len(target_times_utc)
    if n_pts == 0 or not grid_nodes or not grid_series:
        zeros = np.zeros((n_pts, n_times), dtype=np.float64)
        return zeros, zeros.copy(), zeros.copy(), zeros.copy(), [True] * n_pts

    n_nodes = len(grid_nodes)
    node_wind = np.zeros((n_nodes, n_times), dtype=np.float64)
    node_gust = np.zeros((n_nodes, n_times), dtype=np.float64)
    node_rain = np.zeros((n_nodes, n_times), dtype=np.float64)
    node_snow = np.zeros((n_nodes, n_times), dtype=np.float64)
    node_horizon = np.zeros((n_nodes, n_times), dtype=bool)

    for idx, series in enumerate(grid_series):
        for t_idx, ts in enumerate(target_times_utc):
            sample = sample_weather_at(series, ts)
            node_wind[idx, t_idx] = sample.wind_mph
            node_gust[idx, t_idx] = sample.wind_gust_mph
            node_rain[idx, t_idx] = sample.rain_in_hr
            node_snow[idx, t_idx] = sample.snow_in_hr
            node_horizon[idx, t_idx] = sample.status != "ok"

    pts_arr = np.asarray(target_points, dtype=np.float64)  # (P, 2)
    nodes_arr = np.asarray(grid_nodes, dtype=np.float64)  # (G, 2)

    lat_mid_rad = np.radians((pts_arr[:, 0:1] + nodes_arr[None, :, 0]) * 0.5)
    dlat_mi = (pts_arr[:, 0:1] - nodes_arr[None, :, 0]) * 69.0
    dlng_mi = (pts_arr[:, 1:2] - nodes_arr[None, :, 1]) * (69.0 * np.cos(lat_mid_rad))
    dist_sq = dlat_mi * dlat_mi + dlng_mi * dlng_mi  # (P, G)

    k = min(k_nearest, n_nodes)
    nearest_idx = np.argpartition(dist_sq, kth=k - 1, axis=1)[:, :k]  # (P, k)
    nearest_d2 = np.take_along_axis(dist_sq, nearest_idx, axis=1)  # (P, k)

    # Exact hit within 0.25 mi^2 (0.5 mi)
    exact_mask = nearest_d2 <= 0.25
    weights = np.where(exact_mask, 0.0, 1.0 / np.maximum(nearest_d2, 1e-6))
    has_exact = exact_mask.any(axis=1)
    for p_i in np.where(has_exact)[0]:
        first_exact = int(np.argmax(exact_mask[p_i]))
        weights[p_i, :] = 0.0
        weights[p_i, first_exact] = 1.0

    weights /= weights.sum(axis=1, keepdims=True)

    # Contract weighted sum across k nearest grid nodes: (P, k) x (P, k, T) -> (P, T)
    wind_out = np.einsum("pk,pkt->pt", weights, node_wind[nearest_idx])
    gust_out = np.einsum("pk,pkt->pt", weights, node_gust[nearest_idx])
    rain_out = np.einsum("pk,pkt->pt", weights, node_rain[nearest_idx])
    snow_out = np.einsum("pk,pkt->pt", weights, node_snow[nearest_idx])

    horizon_flags = [bool(node_horizon[nearest_idx[p_i, 0]].any()) for p_i in range(n_pts)]
    return wind_out, gust_out, rain_out, snow_out, horizon_flags


def idw_sample_checkpoint_weather(
    lat: float,
    lng: float,
    eta_utc: datetime,
    grid_nodes: list[tuple[float, float]],
    grid_series: list[HourlyWeatherSeries],
    k_nearest: int = 4,
) -> WeatherSample:
    """Evaluate spatial IDW (p=2, k=4) weather at one exact (lat, lng, eta_utc) checkpoint."""
    w, g, r, s, horizon_flags = idw_interpolate_series_at_points(
        [(lat, lng)], grid_nodes, grid_series, (eta_utc,), k_nearest=k_nearest
    )
    status: WeatherStatus = "beyond_horizon" if horizon_flags[0] else "ok"
    return WeatherSample(
        wind_mph=round(float(w[0, 0]), 6),
        wind_gust_mph=round(float(g[0, 0]), 6),
        rain_in_hr=round(float(r[0, 0]), 6),
        snow_in_hr=round(float(s[0, 0]), 6),
        status=status,
    )
