"""Web Mercator sparse corridor grid, cosine edge feathering, and 5-band uint8 quantization."""

from __future__ import annotations

import base64
import math
from datetime import UTC, datetime, timedelta

import numpy as np

from domain.geo import resample_route_points
from domain.models import HeatmapGridMeta, HeatmapPayload, HourlyWeatherSeries
from domain.weather_interp import idw_interpolate_series_at_points


def _lerp_u8(val: float, v_min: float, v_max: float, q_min: int, q_max: int) -> int:
    """Piecewise-linear byte mapping within [q_min, q_max] inclusive."""
    if val <= v_min:
        return q_min
    if val >= v_max:
        return q_max
    t = (val - v_min) / (v_max - v_min)
    return min(q_max, max(q_min, round(q_min + t * (q_max - q_min))))


def quantize_wind_u8(wind_mph: float, load_weight_lbs: float | None = None) -> int:
    """Quantize wind speed (with optional load-rule band promotion) onto [0..255]."""
    w = round(max(0.0, wind_mph), 6)
    if w >= 55.0:
        return _lerp_u8(w, 55.0, 75.0, 204, 255)
    if w >= 45.0:
        if load_weight_lbs is not None and load_weight_lbs > 30_000.0:
            return _lerp_u8(w, 45.0, 55.0, 204, 255)
        return _lerp_u8(w, 45.0, 55.0, 153, 203)
    if w >= 35.0:
        if load_weight_lbs is not None and load_weight_lbs > 40_000.0:
            return _lerp_u8(w, 35.0, 45.0, 153, 203)
        return _lerp_u8(w, 35.0, 45.0, 102, 152)
    if w >= 25.0:
        return _lerp_u8(w, 25.0, 35.0, 51, 101)
    return _lerp_u8(w, 0.0, 25.0, 0, 50)


def quantize_rain_u8(rain_in_hr: float) -> int:
    """Quantize liquid rain (in/hr) onto 5-band piecewise [0..255] stops [51, 102, 153, 204]."""
    r = round(max(0.0, rain_in_hr), 6)
    if r > 1.00:
        return _lerp_u8(r, 1.00, 2.00, 204, 255)
    if r >= 0.50:
        return _lerp_u8(r, 0.50, 1.00, 153, 203)
    if r >= 0.25:
        return _lerp_u8(r, 0.25, 0.50, 102, 152)
    if r >= 0.10:
        return _lerp_u8(r, 0.10, 0.25, 51, 101)
    return _lerp_u8(r, 0.0, 0.10, 0, 50)


def quantize_snow_u8(snow_in_hr: float) -> int:
    """Quantize snowfall rate (in/hr) onto 5-band piecewise [0..255] stops [51, 102, 153, 204]."""
    s = round(max(0.0, snow_in_hr), 6)
    if s > 3.0:
        return _lerp_u8(s, 3.0, 5.0, 204, 255)
    if s >= 2.0:
        return _lerp_u8(s, 2.0, 3.0, 153, 203)
    if s >= 1.0:
        return _lerp_u8(s, 1.0, 2.0, 102, 152)
    if s >= 0.5:
        return _lerp_u8(s, 0.5, 1.0, 51, 101)
    return _lerp_u8(s, 0.0, 0.5, 0, 50)


def quantize_combined_risk_u8(
    wind_mph: float, rain_in_hr: float, snow_in_hr: float, load_weight_lbs: float
) -> int:
    """Combined risk byte preserving load escalation and exact 51/102/153/204 breakpoints."""
    return max(
        quantize_wind_u8(wind_mph, load_weight_lbs),
        quantize_rain_u8(rain_in_hr),
        quantize_snow_u8(snow_in_hr),
    )


def _lat_to_merc_y(lat_deg: float) -> float:
    clamped = max(-85.05112878, min(85.05112878, lat_deg))
    rad = math.radians(clamped)
    return 0.5 - math.log((1.0 + math.sin(rad)) / (1.0 - math.sin(rad))) / (4.0 * math.pi)


def _merc_y_to_lat(merc_y: float) -> float:
    exponent = math.pi * (1.0 - 2.0 * merc_y)
    return math.degrees(2.0 * math.atan(math.exp(exponent)) - math.pi * 0.5)


def _lng_to_merc_x(lng_deg: float) -> float:
    return (lng_deg + 180.0) / 360.0


def build_corridor_lattice(
    route_coords_list: list[tuple[tuple[float, float], ...]],
    max_width: int = 192,
    max_height: int = 128,
    min_buffer_miles: float = 30.0,
) -> tuple[HeatmapGridMeta, np.ndarray, np.ndarray, list[tuple[float, float]]]:
    """Construct Mercator-square sparse corridor cells and cosine edge-feather alpha."""
    all_pts = [pt for coords in route_coords_list for pt in coords]
    lats = [p[0] for p in all_pts]
    lngs = [p[1] for p in all_pts]
    lat_mid = (min(lats) + max(lats)) * 0.5
    cos_mid = max(0.25, math.cos(math.radians(lat_mid)))

    # Initial pad estimate to size Mercator aspect ratio cleanly.
    est_pad_lat = min_buffer_miles / 69.0
    est_pad_lng = min_buffer_miles / (69.0 * cos_mid)
    west = max(-179.9, min(lngs) - est_pad_lng)
    east = min(179.9, max(lngs) + est_pad_lng)
    south = max(-84.0, min(lats) - est_pad_lat)
    north = min(84.0, max(lats) + est_pad_lat)

    merc_x_w = _lng_to_merc_x(west)
    merc_x_e = _lng_to_merc_x(east)
    merc_y_n = _lat_to_merc_y(north)
    merc_y_s = _lat_to_merc_y(south)

    span_x = max(1e-5, merc_x_e - merc_x_w)
    span_y = max(1e-5, merc_y_s - merc_y_n)
    aspect = span_x / span_y

    if aspect >= max_width / max_height:
        width = max_width
        height = max(24, min(max_height, round(max_width / aspect)))
    else:
        height = max_height
        width = max(24, min(max_width, round(max_height * aspect)))

    span_ew_miles = (east - west) * 69.0 * cos_mid
    span_ns_miles = (north - south) * 69.0
    cell_size_miles = max(span_ew_miles / width, span_ns_miles / height)
    buffer_miles = max(min_buffer_miles, float(math.ceil(2.5 * cell_size_miles)))

    # Re-pad bbox if adaptive buffer grew beyond initial 30 mi estimate.
    if buffer_miles > min_buffer_miles:
        pad_lat = buffer_miles / 69.0
        pad_lng = buffer_miles / (69.0 * cos_mid)
        west = max(-179.9, min(lngs) - pad_lng)
        east = min(179.9, max(lngs) + pad_lng)
        south = max(-84.0, min(lats) - pad_lat)
        north = min(84.0, max(lats) + pad_lat)
        merc_y_n = _lat_to_merc_y(north)
        merc_y_s = _lat_to_merc_y(south)

    px = np.arange(width, dtype=np.float64)
    py = np.arange(height, dtype=np.float64)
    grid_lngs = west + ((px + 0.5) / width) * (east - west)
    grid_merc_y = merc_y_n + ((py + 0.5) / height) * (merc_y_s - merc_y_n)
    grid_lats = np.array([_merc_y_to_lat(float(my)) for my in grid_merc_y], dtype=np.float64)

    cell_lat = np.repeat(grid_lats[:, None], width, axis=1)  # (H, W)
    cell_lng = np.repeat(grid_lngs[None, :], height, axis=0)  # (H, W)

    # Compute exact distance (miles) to nearest segment across all routes (<= 160 resampled pts each).
    px_mi = cell_lng * 69.0 * cos_mid
    py_mi = cell_lat * 69.0
    min_d2 = np.full((height, width), np.inf, dtype=np.float64)
    for coords in route_coords_list:
        simplified = resample_route_points(coords, min(160, max(16, len(coords))))
        for i in range(len(simplified) - 1):
            a_lat, a_lng = simplified[i]
            b_lat, b_lng = simplified[i + 1]
            # Vectorized projection onto segment AB in local tangent-mile coordinates
            ax_mi = a_lng * 69.0 * cos_mid
            ay_mi = a_lat * 69.0
            bx_mi = b_lng * 69.0 * cos_mid
            by_mi = b_lat * 69.0

            abx = bx_mi - ax_mi
            aby = by_mi - ay_mi
            ab2 = abx * abx + aby * aby
            if ab2 <= 1e-9:
                d2 = (px_mi - ax_mi) ** 2 + (py_mi - ay_mi) ** 2
            else:
                t = np.clip(((px_mi - ax_mi) * abx + (py_mi - ay_mi) * aby) / ab2, 0.0, 1.0)
                proj_x = ax_mi + t * abx
                proj_y = ay_mi + t * aby
                d2 = (px_mi - proj_x) ** 2 + (py_mi - proj_y) ** 2
            min_d2 = np.minimum(min_d2, d2)

    min_dist_mi = np.sqrt(min_d2)
    active_mask = min_dist_mi <= buffer_miles
    rows, cols = np.nonzero(active_mask)

    # Safety: if a very short route misses cell centers, force nearest cell center active.
    if len(rows) == 0:
        flat_min = int(np.argmin(min_dist_mi))
        rows = np.array([flat_min // width], dtype=np.int64)
        cols = np.array([flat_min % width], dtype=np.int64)

    cell_indices = (rows * width + cols).astype(np.uint16)
    active_dists = min_dist_mi[rows, cols]
    inner_core_mi = max(12.0, buffer_miles - 12.0)

    ratio = np.clip(
        (active_dists - inner_core_mi) / max(1e-9, buffer_miles - inner_core_mi), 0.0, 1.0
    )
    taper = 0.5 * (1.0 + np.cos(math.pi * ratio))
    feather = np.where(
        active_dists <= inner_core_mi,
        255,
        np.where(active_dists >= buffer_miles, 0, np.rint(255.0 * taper)),
    ).astype(np.uint8)

    active_coords = [
        (float(cell_lat[r, c]), float(cell_lng[r, c])) for r, c in zip(rows, cols, strict=True)
    ]
    meta = HeatmapGridMeta(
        width=width,
        height=height,
        bbox=(round(west, 6), round(south, 6), round(east, 6), round(north, 6)),
        merc_y_north=round(merc_y_n, 8),
        merc_y_south=round(merc_y_s, 8),
        cell_size_miles=round(cell_size_miles, 2),
        buffer_miles=round(buffer_miles, 2),
        active_cell_count=len(active_coords),
    )
    return meta, cell_indices, feather, active_coords


def _vectorize_piecewise(
    values: np.ndarray,
    tiers: tuple[tuple[np.ndarray, float, float, int, int], ...],
) -> np.ndarray:
    """Vectorized equivalent of piecewise linear quantization over disjoint boolean masks."""
    out = np.zeros(values.shape, dtype=np.uint8)
    for mask, v_min, v_max, q_min, q_max in tiers:
        if not mask.any():
            continue
        t = np.clip((values[mask] - v_min) / (v_max - v_min), 0.0, 1.0)
        q = np.clip(np.rint(q_min + t * (q_max - q_min)), q_min, q_max)
        out[mask] = q.astype(np.uint8)
    return out


def _quantize_wind_vec(arr: np.ndarray, load_weight_lbs: float | None) -> np.ndarray:
    w = np.round(np.maximum(0.0, arr), 6)
    q45_lo, q45_hi = (
        (204, 255) if (load_weight_lbs is not None and load_weight_lbs > 30_000.0) else (153, 203)
    )
    q35_lo, q35_hi = (
        (153, 203) if (load_weight_lbs is not None and load_weight_lbs > 40_000.0) else (102, 152)
    )
    return _vectorize_piecewise(
        w,
        (
            (w >= 55.0, 55.0, 75.0, 204, 255),
            ((w >= 45.0) & (w < 55.0), 45.0, 55.0, q45_lo, q45_hi),
            ((w >= 35.0) & (w < 45.0), 35.0, 45.0, q35_lo, q35_hi),
            ((w >= 25.0) & (w < 35.0), 25.0, 35.0, 51, 101),
            (w < 25.0, 0.0, 25.0, 0, 50),
        ),
    )


def _quantize_precip_vec(
    arr: np.ndarray,
    stops: tuple[tuple[float, float, int, int, bool], ...],
) -> np.ndarray:
    v = np.round(np.maximum(0.0, arr), 6)
    tiers: list[tuple[np.ndarray, float, float, int, int]] = []
    # Build mutually exclusive band masks ordered top-down from highest threshold.
    remaining = np.ones(v.shape, dtype=bool)
    for v_min, v_max, q_min, q_max, strict_gt in stops:
        cond = (v > v_min) if strict_gt else (v >= v_min)
        mask = remaining & cond
        remaining = remaining & ~mask
        tiers.append((mask, v_min, v_max, q_min, q_max))
    return _vectorize_piecewise(v, tuple(tiers))


_RAIN_STOPS = (
    (1.00, 2.00, 204, 255, True),
    (0.50, 1.00, 153, 203, False),
    (0.25, 0.50, 102, 152, False),
    (0.10, 0.25, 51, 101, False),
    (0.0, 0.10, 0, 50, False),
)
_SNOW_STOPS = (
    (3.0, 5.0, 204, 255, True),
    (2.0, 3.0, 153, 203, False),
    (1.0, 2.0, 102, 152, False),
    (0.5, 1.0, 51, 101, False),
    (0.0, 0.5, 0, 50, False),
)


def encode_corridor_heatmap(
    route_coords_list: list[tuple[tuple[float, float], ...]],
    departure_utc: datetime,
    load_weight_lbs: float,
    grid_nodes: list[tuple[float, float]],
    grid_series: list[HourlyWeatherSeries],
    max_width: int = 192,
    max_height: int = 128,
) -> HeatmapPayload:
    """Build and base64-pack the 49-frame 0-48h Web Mercator corridor heatmap payload."""
    meta, cell_indices, feather, active_coords = build_corridor_lattice(
        route_coords_list, max_width=max_width, max_height=max_height
    )

    base_utc = departure_utc.astimezone(UTC).replace(minute=0, second=0, microsecond=0)
    hour_count = 49
    frame_times = tuple(base_utc + timedelta(hours=h) for h in range(hour_count))

    wind_mat, _, rain_mat, snow_mat, _ = idw_interpolate_series_at_points(
        active_coords, grid_nodes, grid_series, frame_times
    )  # shape (N, 49)

    # Transpose to row-major (hour, cell) order: Uint8[49 * N]
    w_flat = wind_mat.T.reshape(-1)
    r_flat = rain_mat.T.reshape(-1)
    s_flat = snow_mat.T.reshape(-1)

    q_wind = _quantize_wind_vec(w_flat, None)
    q_rain = _quantize_precip_vec(r_flat, _RAIN_STOPS)
    q_snow = _quantize_precip_vec(s_flat, _SNOW_STOPS)
    q_wind_loaded = _quantize_wind_vec(w_flat, load_weight_lbs)
    q_risk = np.maximum(np.maximum(q_wind_loaded, q_rain), q_snow)

    return HeatmapPayload(
        base_utc=base_utc,
        hour_count=hour_count,
        grid=meta,
        cell_indices_b64=base64.b64encode(cell_indices.astype("<u2").tobytes()).decode("ascii"),
        feather_alpha_b64=base64.b64encode(feather.tobytes()).decode("ascii"),
        frames_risk_b64=base64.b64encode(q_risk.tobytes()).decode("ascii"),
        frames_wind_b64=base64.b64encode(q_wind.tobytes()).decode("ascii"),
        frames_rain_b64=base64.b64encode(q_rain.tobytes()).decode("ascii"),
        frames_snow_b64=base64.b64encode(q_snow.tobytes()).decode("ascii"),
    )
