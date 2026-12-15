"""Spherical geometry, polyline decoding, checkpoint sampling, and 4-tier segment ETAs."""

from __future__ import annotations

import math
from bisect import bisect_right

from domain.models import (
    DomainValidationError,
    EtaTier,
    InstructionAnchor,
    RawRouteData,
    SamplingInterval,
)

METERS_PER_MILE = 1609.344
EARTH_RADIUS_METERS = 6_371_008.8
EARTH_RADIUS_MILES = EARTH_RADIUS_METERS / METERS_PER_MILE
MIN_ROUTABLE_MILES = 0.05


def decode_polyline(encoded: str, precision: int = 6) -> tuple[tuple[float, float], ...]:
    """Decode Google/OSRM/HERE variable-length encoded polyline to (lat, lng) pairs."""
    if not encoded:
        return ()

    scale = float(10**precision)
    coords: list[tuple[float, float]] = []
    index = 0
    lat = 0
    lng = 0
    length = len(encoded)

    while index < length:
        for is_lng in (False, True):
            shift = 0
            result = 0
            while True:
                if index >= length:
                    raise DomainValidationError(
                        code="INVALID_GEOMETRY",
                        message="Truncated encoded polyline.",
                    )
                byte = ord(encoded[index]) - 63
                index += 1
                result |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            delta = ~(result >> 1) if (result & 1) else (result >> 1)
            if is_lng:
                lng += delta
            else:
                lat += delta

        lat_deg = lat / scale
        lng_deg = lng / scale
        if not (-90.0 <= lat_deg <= 90.0 and -180.0 <= lng_deg <= 180.0):
            raise DomainValidationError(
                code="INVALID_GEOMETRY",
                message=f"Decoded coordinate out of WGS84 bounds: ({lat_deg}, {lng_deg}).",
            )
        coords.append((lat_deg, lng_deg))

    return tuple(coords)


def haversine_miles(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Great-circle Haversine distance in international miles."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dphi = phi2 - phi1
    dlambda = math.radians(lng2 - lng1)
    a = math.sin(dphi * 0.5) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlambda * 0.5) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))
    return EARTH_RADIUS_MILES * c


def forward_bearing_rad(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Initial great-circle bearing in radians [0, 2*pi) from p1 to p2."""
    phi1 = math.radians(lat1)
    phi2 = math.radians(lat2)
    dlambda = math.radians(lng2 - lng1)
    y = math.sin(dlambda) * math.cos(phi2)
    x = math.cos(phi1) * math.sin(phi2) - math.sin(phi1) * math.cos(phi2) * math.cos(dlambda)
    return math.atan2(y, x) % (2.0 * math.pi)


def destination_point(
    lat: float, lng: float, bearing_rad: float, distance_miles: float
) -> tuple[float, float]:
    """Project a coordinate along a great-circle bearing by distance_miles."""
    phi1 = math.radians(lat)
    lam1 = math.radians(lng)
    delta = distance_miles / EARTH_RADIUS_MILES

    sin_phi2 = math.sin(phi1) * math.cos(delta) + math.cos(phi1) * math.sin(delta) * math.cos(
        bearing_rad
    )
    phi2 = math.asin(max(-1.0, min(1.0, sin_phi2)))
    lam2 = lam1 + math.atan2(
        math.sin(bearing_rad) * math.sin(delta) * math.cos(phi1),
        math.cos(delta) - math.sin(phi1) * math.sin(phi2),
    )
    # Wrap longitude cleanly to [-180, 180].
    lng2 = ((math.degrees(lam2) + 540.0) % 360.0) - 180.0
    return (math.degrees(phi2), lng2)


def slerp_coord(
    p1: tuple[float, float], p2: tuple[float, float], fraction: float
) -> tuple[float, float]:
    """Spherical linear interpolation between two (lat, lng) coordinates."""
    t = max(0.0, min(1.0, fraction))
    if t == 0.0:
        return p1
    if t == 1.0:
        return p2

    phi1, lam1 = math.radians(p1[0]), math.radians(p1[1])
    phi2, lam2 = math.radians(p2[0]), math.radians(p2[1])

    dphi = phi2 - phi1
    dlam = lam2 - lam1
    a = math.sin(dphi * 0.5) ** 2 + math.cos(phi1) * math.cos(phi2) * math.sin(dlam * 0.5) ** 2
    c = 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))

    if c < 1e-9:
        return (p1[0] + t * (p2[0] - p1[0]), p1[1] + t * (p2[1] - p1[1]))

    sin_c = math.sin(c)
    weight_a = math.sin((1.0 - t) * c) / sin_c
    weight_b = math.sin(t * c) / sin_c

    x = weight_a * math.cos(phi1) * math.cos(lam1) + weight_b * math.cos(phi2) * math.cos(lam2)
    y = weight_a * math.cos(phi1) * math.sin(lam1) + weight_b * math.cos(phi2) * math.sin(lam2)
    z = weight_a * math.sin(phi1) + weight_b * math.sin(phi2)

    lat_out = math.degrees(math.atan2(z, math.sqrt(x * x + y * y)))
    lng_out = math.degrees(math.atan2(y, x))
    return (lat_out, lng_out)


def _compute_raw_edge_miles(coords: tuple[tuple[float, float], ...]) -> list[float]:
    return [
        haversine_miles(coords[i][0], coords[i][1], coords[i + 1][0], coords[i + 1][1])
        for i in range(len(coords) - 1)
    ]


def _distribute_durations_by_distance(
    edge_miles: list[float], total_duration: float
) -> list[float]:
    """Distribute duration across edges proportionally to distance (equal fallback on zero-length)."""
    n_edges = len(edge_miles)
    if n_edges == 0:
        return []
    span_miles = sum(edge_miles)
    if span_miles > 1e-9:
        return [total_duration * (d / span_miles) for d in edge_miles]
    even = total_duration / n_edges
    return [even] * n_edges


def _build_durations_from_anchors(
    edge_miles: list[float],
    anchors: tuple[InstructionAnchor, ...],
    total_duration_seconds: float,
) -> list[float] | None:
    """Derive per-edge durations from TomTom instruction pointIndex milestones."""
    n_vertices = len(edge_miles) + 1
    valid_anchors: list[tuple[int, float]] = [(0, 0.0)]
    last_idx = 0
    last_time = 0.0

    for anchor in sorted(anchors, key=lambda a: (a.point_index, a.travel_time_seconds)):
        idx = max(0, min(n_vertices - 1, anchor.point_index))
        t = max(last_time, float(anchor.travel_time_seconds))
        if idx > last_idx:
            valid_anchors.append((idx, t))
            last_idx = idx
            last_time = t
        elif idx == last_idx and idx == n_vertices - 1:
            valid_anchors[-1] = (idx, max(t, valid_anchors[-1][1]))
            last_time = valid_anchors[-1][1]

    if len(valid_anchors) < 2:
        return None

    if valid_anchors[-1][0] < n_vertices - 1:
        end_t = max(last_time, float(total_duration_seconds))
        valid_anchors.append((n_vertices - 1, end_t))

    edge_durations = [0.0] * len(edge_miles)
    for k in range(len(valid_anchors) - 1):
        i0, t0 = valid_anchors[k]
        i1, t1 = valid_anchors[k + 1]
        if i1 <= i0:
            continue
        dt = max(0.0, t1 - t0)
        span_edges = edge_miles[i0:i1]
        distributed = _distribute_durations_by_distance(span_edges, dt)
        for offset, dur in enumerate(distributed):
            edge_durations[i0 + offset] = dur

    raw_sum = sum(edge_durations)
    if raw_sum <= 0.0 and total_duration_seconds > 0.0:
        return None
    if raw_sum > 0.0 and abs(raw_sum - total_duration_seconds) > 0.1:
        scale = total_duration_seconds / raw_sum
        edge_durations = [d * scale for d in edge_durations]
    return edge_durations


def _build_durations_from_steps(
    coords: tuple[tuple[float, float], ...],
    raw_edge_miles: list[float],
    route: RawRouteData,
) -> list[float] | None:
    """Derive per-edge durations from maneuver steps aligned to route edges."""
    if not route.steps:
        return None

    n_edges = len(raw_edge_miles)
    # If step coord counts align with route vertices, distribute within step vertex spans.
    expected_step_edges = sum(max(0, len(step.coords) - 1) for step in route.steps)
    total_dur = max(0.0, float(route.duration_seconds))

    if expected_step_edges == n_edges and n_edges > 0:
        durations: list[float] = []
        avg_speed_mps = (
            route.distance_meters / total_dur
            if total_dur > 0 and route.distance_meters > 0
            else 25.0
        )
        edge_idx = 0
        for step in route.steps:
            k_edges = max(0, len(step.coords) - 1)
            if k_edges == 0:
                continue
            step_edges = raw_edge_miles[edge_idx : edge_idx + k_edges]
            edge_idx += k_edges
            step_dur = max(0.0, float(step.duration_seconds))
            if step_dur == 0.0 and step.distance_meters > 0.0:
                step_dur = step.distance_meters / avg_speed_mps
            durations.extend(_distribute_durations_by_distance(step_edges, step_dur))

        raw_sum = sum(durations)
        if raw_sum > 0.0:
            scale = total_dur / raw_sum
            return [d * scale for d in durations]

    # Distance-cursor mapping when step geometry counts don't match overview polyline vertices.
    total_step_dist = sum(max(0.0, s.distance_meters) for s in route.steps)
    if total_step_dist <= 0.0 or sum(raw_edge_miles) <= 0.0:
        return None

    cum_step_miles = [0.0]
    cum_step_dur = [0.0]
    for step in route.steps:
        cum_step_miles.append(cum_step_miles[-1] + max(0.0, step.distance_meters) / METERS_PER_MILE)
        cum_step_dur.append(cum_step_dur[-1] + max(0.0, step.duration_seconds))

    total_poly_miles = sum(raw_edge_miles)
    step_total_miles = cum_step_miles[-1]
    mile_scale = step_total_miles / total_poly_miles

    def _time_at_mile(m: float) -> float:
        idx = max(0, min(len(cum_step_miles) - 2, bisect_right(cum_step_miles, m) - 1))
        m0, m1 = cum_step_miles[idx], cum_step_miles[idx + 1]
        t0, t1 = cum_step_dur[idx], cum_step_dur[idx + 1]
        if m1 <= m0:
            return t1
        return t0 + ((m - m0) / (m1 - m0)) * (t1 - t0)

    cum_poly = 0.0
    prev_t = 0.0
    durations = []
    for edge_mi in raw_edge_miles:
        cum_poly += edge_mi
        next_t = _time_at_mile(cum_poly * mile_scale)
        durations.append(max(0.0, next_t - prev_t))
        prev_t = next_t

    raw_sum = sum(durations)
    if raw_sum <= 0.0:
        return None
    scale = total_dur / raw_sum
    return [d * scale for d in durations]


def build_eta_profile(route: RawRouteData) -> tuple[list[float], list[float], EtaTier]:
    """Construct cumulative mile markers s_0..s_N and cumulative durations tau_0..tau_N."""
    if len(route.coords) < 2:
        raise DomainValidationError(
            code="INVALID_GEOMETRY",
            message="Route must contain at least 2 coordinates.",
        )

    total_miles = route.distance_meters / METERS_PER_MILE
    if total_miles < MIN_ROUTABLE_MILES:
        raise DomainValidationError(
            code="ORIGIN_EQUALS_DESTINATION",
            message="Origin and destination are effectively identical (< 0.05 miles).",
        )

    n_edges = len(route.coords) - 1
    total_dur = max(0.0, float(route.duration_seconds))
    raw_edge_miles = _compute_raw_edge_miles(route.coords)

    # Tier 1a: Exact per-edge OSRM/HERE annotations
    if (
        route.edge_distances_meters is not None
        and route.edge_durations_seconds is not None
        and len(route.edge_distances_meters) == n_edges
        and len(route.edge_durations_seconds) == n_edges
    ):
        edge_miles = [max(0.0, d) / METERS_PER_MILE for d in route.edge_distances_meters]
        edge_durs = [max(0.0, t) for t in route.edge_durations_seconds]
        tier: EtaTier = "annotations"
    else:
        poly_total = sum(raw_edge_miles)
        if poly_total > 1e-9:
            scale_mi = total_miles / poly_total
            edge_miles = [d * scale_mi for d in raw_edge_miles]
        else:
            edge_miles = [total_miles / n_edges] * n_edges

        anchor_durs = (
            _build_durations_from_anchors(edge_miles, route.instruction_anchors, total_dur)
            if route.instruction_anchors
            else None
        )
        if anchor_durs is not None:
            edge_durs = anchor_durs
            tier = "instruction_anchors"
        else:
            step_durs = _build_durations_from_steps(route.coords, raw_edge_miles, route)
            if step_durs is not None:
                edge_durs = step_durs
                tier = "steps"
            else:
                edge_durs = _distribute_durations_by_distance(edge_miles, total_dur)
                tier = "uniform_fallback"

    # Normalize totals to match canonical distance & duration strictly.
    sum_mi = sum(edge_miles)
    if sum_mi > 0.0 and abs(sum_mi - total_miles) > 1e-6:
        mi_scale = total_miles / sum_mi
        edge_miles = [d * mi_scale for d in edge_miles]

    sum_dur = sum(edge_durs)
    if sum_dur > 0.0 and abs(sum_dur - total_dur) > 0.1:
        dur_scale = total_dur / sum_dur
        edge_durs = [t * dur_scale for t in edge_durs]

    cum_miles = [0.0]
    cum_secs = [0.0]
    for dm, dt in zip(edge_miles, edge_durs, strict=True):
        cum_miles.append(cum_miles[-1] + dm)
        cum_secs.append(cum_secs[-1] + dt)
    cum_miles[-1] = total_miles
    cum_secs[-1] = total_dur

    return cum_miles, cum_secs, tier


def generate_checkpoint_mile_markers(
    total_distance_miles: float, interval_miles: SamplingInterval
) -> list[float]:
    """Generate sorted mile markers [0.0, step, 2*step, ..., total_distance_miles]."""
    if total_distance_miles <= 0.0:
        return [0.0]

    markers: list[float] = [0.0]
    step = float(interval_miles)
    k = 1
    while k * step < total_distance_miles - 1e-4:
        markers.append(round(k * step, 4))
        k += 1
    markers.append(total_distance_miles)
    return markers


def sample_route_checkpoints(
    route: RawRouteData, interval_miles: SamplingInterval
) -> tuple[list[tuple[int, float, float, float, float]], EtaTier]:
    """Sample geodesic (index, mile_marker, lat, lng, elapsed_seconds) along a route."""
    cum_miles, cum_secs, tier = build_eta_profile(route)
    total_miles = cum_miles[-1]
    total_secs = cum_secs[-1]
    markers = generate_checkpoint_mile_markers(total_miles, interval_miles)

    checkpoints: list[tuple[int, float, float, float, float]] = []
    n_edges = len(route.coords) - 1

    for idx, marker in enumerate(markers):
        if marker <= 0.0:
            lat, lng = route.coords[0]
            checkpoints.append((idx, 0.0, lat, lng, 0.0))
            continue
        if marker >= total_miles - 1e-7:
            lat, lng = route.coords[-1]
            checkpoints.append((idx, total_miles, lat, lng, total_secs))
            continue

        edge_idx = max(0, min(n_edges - 1, bisect_right(cum_miles, marker) - 1))
        s0, s1 = cum_miles[edge_idx], cum_miles[edge_idx + 1]
        t0, t1 = cum_secs[edge_idx], cum_secs[edge_idx + 1]
        frac = (marker - s0) / (s1 - s0) if s1 > s0 else 0.0
        frac = max(0.0, min(1.0, frac))

        lat, lng = slerp_coord(route.coords[edge_idx], route.coords[edge_idx + 1], frac)
        elapsed = t0 + frac * (t1 - t0)
        checkpoints.append((idx, marker, lat, lng, elapsed))

    return checkpoints, tier


def resample_route_points(
    coords: tuple[tuple[float, float], ...], count: int
) -> list[tuple[float, float]]:
    """Resample a polyline to `count` evenly arc-length spaced (lat, lng) coordinates."""
    if not coords:
        return []
    if len(coords) == 1 or count <= 1:
        return [coords[0]]

    edge_miles = _compute_raw_edge_miles(coords)
    cum_miles = [0.0]
    for dm in edge_miles:
        cum_miles.append(cum_miles[-1] + dm)
    total = cum_miles[-1]
    if total <= 1e-9:
        return [coords[0]] * count

    out: list[tuple[float, float]] = []
    n_edges = len(coords) - 1
    for i in range(count):
        target = total * (i / (count - 1))
        if i == count - 1:
            out.append(coords[-1])
            continue
        edge_idx = max(0, min(n_edges - 1, bisect_right(cum_miles, target) - 1))
        s0, s1 = cum_miles[edge_idx], cum_miles[edge_idx + 1]
        frac = (target - s0) / (s1 - s0) if s1 > s0 else 0.0
        out.append(slerp_coord(coords[edge_idx], coords[edge_idx + 1], frac))
    return out
