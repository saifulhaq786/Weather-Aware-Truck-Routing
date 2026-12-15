"""3-route deduplication, spur detection, and controlled perpendicular detour generation."""

from __future__ import annotations

from domain.geo import (
    METERS_PER_MILE,
    destination_point,
    forward_bearing_rad,
    haversine_miles,
    resample_route_points,
)
from domain.models import RawRouteData, RouteSource

API_OVERLAP_REJECT_THRESHOLD = 0.90
DETOUR_OVERLAP_REJECT_THRESHOLD = 0.85
PRIMARY_MAX_DISTANCE_MULT = 1.65
PRIMARY_MAX_DURATION_MULT = 1.75
RELAXED_MAX_DISTANCE_MULT = 1.85
RELAXED_MAX_DURATION_MULT = 1.95


def compute_adaptive_overlap_miles(primary_distance_miles: float) -> float:
    """Compute adaptive corridor overlap radius in miles: clamp(0.015 * D, 0.25, 10.0)."""
    return max(0.25, min(10.0, 0.015 * max(0.0, primary_distance_miles)))


def compute_corridor_overlap(
    route_a: tuple[tuple[float, float], ...],
    route_b: tuple[tuple[float, float], ...],
    threshold_miles: float,
) -> float:
    """Symmetric interior corridor overlap fraction O(A, B) in [0.0, 1.0]."""
    sample_a_50 = resample_route_points(route_a, 50)
    sample_b_50 = resample_route_points(route_b, 50)
    dense_a = resample_route_points(route_a, 100)
    dense_b = resample_route_points(route_b, 100)

    interior_a = sample_a_50[3:47] if len(sample_a_50) >= 47 else sample_a_50
    interior_b = sample_b_50[3:47] if len(sample_b_50) >= 47 else sample_b_50

    if not interior_a or not interior_b or not dense_a or not dense_b:
        return 1.0

    def _one_way(interior: list[tuple[float, float]], dense: list[tuple[float, float]]) -> float:
        hits = 0
        for lat1, lng1 in interior:
            if any(
                haversine_miles(lat1, lng1, lat2, lng2) < threshold_miles for lat2, lng2 in dense
            ):
                hits += 1
        return hits / len(interior)

    return (_one_way(interior_a, dense_b) + _one_way(interior_b, dense_a)) * 0.5


def is_out_and_back_spur(
    leg1_coords: tuple[tuple[float, float], ...],
    leg2_coords: tuple[tuple[float, float], ...],
    spur_tolerance_miles: float = 0.15,
) -> bool:
    """Detect whether the approach to and departure from a via waypoint retrace the same spur."""
    if len(leg1_coords) < 3 or len(leg2_coords) < 3:
        return False

    leg1_tail_count = max(2, round(len(leg1_coords) * 0.05))
    leg2_head_count = max(2, round(len(leg2_coords) * 0.05))
    leg1_tail = leg1_coords[-leg1_tail_count:-1]  # exclude exact via junction vertex
    leg2_head = leg2_coords[1:leg2_head_count]
    if not leg1_tail or not leg2_head:
        return False

    overlapping = sum(
        1
        for p1 in leg1_tail
        if any(
            haversine_miles(p1[0], p1[1], p2[0], p2[1]) < spur_tolerance_miles for p2 in leg2_head
        )
    )
    return (overlapping / len(leg1_tail)) >= 0.6


def plan_detour_waypoints(
    primary: RawRouteData,
    wave: int = 1,
) -> list[tuple[RouteSource, float, float]]:
    """Generate left/right perpendicular via-waypoints around primary route anchors."""
    primary_miles = primary.distance_meters / METERS_PER_MILE
    origin = primary.coords[0]
    dest = primary.coords[-1]
    gc_miles = max(2.0, haversine_miles(origin[0], origin[1], dest[0], dest[1]))

    dense = resample_route_points(primary.coords, 101)
    if wave == 1:
        specs: list[tuple[float, float]] = [(0.50, 0.12), (0.50, 0.25)]
    else:
        specs = [(0.35, 0.18), (0.65, 0.18)]

    planned: list[tuple[RouteSource, float, float]] = []
    for anchor_frac, alpha in specs:
        idx_mid = max(1, min(99, round(anchor_frac * 100)))
        idx_before = max(0, idx_mid - 5)
        idx_after = min(100, idx_mid + 5)

        anchor_lat, anchor_lng = dense[idx_mid]
        if primary_miles < 10.0:
            bearing = forward_bearing_rad(origin[0], origin[1], dest[0], dest[1])
        else:
            p_b = dense[idx_before]
            p_a = dense[idx_after]
            bearing = forward_bearing_rad(p_b[0], p_b[1], p_a[0], p_a[1])

        offset_miles = max(1.5, min(180.0, alpha * gc_miles))
        source_left: RouteSource = "detour_left" if wave == 1 else "detour_extended"
        source_right: RouteSource = "detour_right" if wave == 1 else "detour_extended"

        left_lat, left_lng = destination_point(
            anchor_lat, anchor_lng, bearing - 1.5707963267948966, offset_miles
        )
        right_lat, right_lng = destination_point(
            anchor_lat, anchor_lng, bearing + 1.5707963267948966, offset_miles
        )
        planned.append((source_left, left_lat, left_lng))
        planned.append((source_right, right_lat, right_lng))

    return planned


def deduplicate_api_routes(routes: list[RawRouteData]) -> list[RawRouteData]:
    """Keep primary fastest route plus up to 2 genuinely distinct API alternatives."""
    if not routes:
        return []

    sorted_routes = sorted(routes, key=lambda r: (r.duration_seconds, r.distance_meters))
    kept: list[RawRouteData] = [sorted_routes[0]]
    primary_miles = kept[0].distance_meters / METERS_PER_MILE
    threshold_mi = compute_adaptive_overlap_miles(primary_miles)

    for candidate in sorted_routes[1:]:
        if len(kept) >= 3:
            break
        if any(
            compute_corridor_overlap(candidate.coords, existing.coords, threshold_mi)
            > API_OVERLAP_REJECT_THRESHOLD
            for existing in kept
        ):
            continue
        kept.append(candidate)

    return kept


def select_detour_routes(
    existing: list[RawRouteData],
    candidates: list[RawRouteData],
    relax_bounds: bool = False,
) -> list[RawRouteData]:
    """Filter and pick distinct detour routes preferring both left and right corridor sides."""
    if not existing or len(existing) >= 3:
        return existing[:3]

    primary = existing[0]
    primary_miles = primary.distance_meters / METERS_PER_MILE
    threshold_mi = compute_adaptive_overlap_miles(primary_miles)
    max_dist = primary.distance_meters * (
        RELAXED_MAX_DISTANCE_MULT if relax_bounds else PRIMARY_MAX_DISTANCE_MULT
    )
    max_dur = primary.duration_seconds * (
        RELAXED_MAX_DURATION_MULT if relax_bounds else PRIMARY_MAX_DURATION_MULT
    )

    valid: list[RawRouteData] = []
    for cand in sorted(candidates, key=lambda r: (r.duration_seconds, r.distance_meters)):
        if cand.distance_meters > max_dist or cand.duration_seconds > max_dur:
            continue
        if any(
            compute_corridor_overlap(cand.coords, k.coords, threshold_mi)
            > DETOUR_OVERLAP_REJECT_THRESHOLD
            for k in existing
        ):
            continue
        valid.append(cand)

    selected = list(existing)
    used_sources = {r.source for r in selected}

    # First pass: prioritize opposite-side diversity (left vs right)
    for cand in valid:
        if len(selected) >= 3:
            break
        if cand.source in used_sources and cand.source in {"detour_left", "detour_right"}:
            continue
        if any(
            compute_corridor_overlap(cand.coords, k.coords, threshold_mi)
            > DETOUR_OVERLAP_REJECT_THRESHOLD
            for k in selected
        ):
            continue
        selected.append(cand)
        used_sources.add(cand.source)

    # Second pass: fill remaining slot if only one side yielded viable roads
    for cand in valid:
        if len(selected) >= 3:
            break
        if cand in selected:
            continue
        if any(
            compute_corridor_overlap(cand.coords, k.coords, threshold_mi)
            > DETOUR_OVERLAP_REJECT_THRESHOLD
            for k in selected
        ):
            continue
        selected.append(cand)

    return selected[:3]
