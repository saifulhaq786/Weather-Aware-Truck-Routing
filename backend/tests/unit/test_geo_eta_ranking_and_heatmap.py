"""Geodesic SLERP, 4-tier ETA, Voronoi conservation, ranking, DST, and detour tests (GT-04..GT-12)."""

from __future__ import annotations

import math
from datetime import UTC, datetime, timedelta

import pytest
from domain.detour import (
    compute_corridor_overlap,
    deduplicate_api_routes,
    is_out_and_back_spur,
    plan_detour_waypoints,
    select_detour_routes,
)
from domain.geo import (
    METERS_PER_MILE,
    decode_polyline,
    haversine_miles,
    sample_route_checkpoints,
)
from domain.heatmap_encoder import (
    encode_corridor_heatmap,
    quantize_combined_risk_u8,
    quantize_rain_u8,
    quantize_snow_u8,
    quantize_wind_u8,
)
from domain.models import (
    DomainValidationError,
    InstructionAnchor,
    RawRouteData,
)
from domain.risk_engine import (
    compute_voronoi_weights,
    evaluate_route,
    recommend_routes,
    route_sort_key,
)
from domain.timezones import parse_departure_datetime
from tests.conftest import make_constant_series


def test_gt04_slerp_annotations_and_instruction_anchor_eta() -> None:
    # Equator 20 mi + 30 mi segments
    deg_20mi = 20.0 / 69.0934
    deg_50mi = 50.0 / 69.0934
    coords = ((0.0, 0.0), (0.0, deg_20mi), (0.0, deg_50mi))
    d0 = 20.0 * METERS_PER_MILE
    d1 = 30.0 * METERS_PER_MILE

    # Tier 1a: annotations
    raw_ann = RawRouteData(
        coords=coords,
        distance_meters=d0 + d1,
        duration_seconds=5400.0,
        source="api_primary",
        edge_distances_meters=(d0, d1),
        edge_durations_seconds=(3600.0, 1800.0),
    )
    cps_ann, tier_ann = sample_route_checkpoints(raw_ann, interval_miles=25)
    assert tier_ann == "annotations"
    assert [round(c[1], 4) for c in cps_ann] == [0.0, 25.0, 50.0]
    assert abs(cps_ann[1][4] - 3900.0) < 1e-3  # 3600 + (5/30)*1800 = 3900 s

    # Tier 1b: TomTom InstructionAnchor produces identical variable-speed ETA
    raw_anc = RawRouteData(
        coords=coords,
        distance_meters=d0 + d1,
        duration_seconds=5400.0,
        source="api_primary",
        instruction_anchors=(
            InstructionAnchor(point_index=0, route_offset_meters=0.0, travel_time_seconds=0.0),
            InstructionAnchor(point_index=1, route_offset_meters=d0, travel_time_seconds=3600.0),
            InstructionAnchor(
                point_index=2, route_offset_meters=d0 + d1, travel_time_seconds=5400.0
            ),
        ),
    )
    cps_anc, tier_anc = sample_route_checkpoints(raw_anc, interval_miles=25)
    assert tier_anc == "instruction_anchors"
    assert abs(cps_anc[1][4] - 3900.0) < 1e-2


def test_gt04b_piecewise_quantization_stops() -> None:
    assert quantize_wind_u8(25.0) == 51
    assert quantize_wind_u8(35.0) == 102
    assert quantize_wind_u8(45.0) == 153
    assert quantize_wind_u8(55.0) == 204
    assert quantize_wind_u8(36.0, 45_000.0) >= 153  # >40k load escalates into Severe band
    assert quantize_wind_u8(46.0, 35_000.0) >= 204  # >30k load escalates into No Travel band
    assert quantize_rain_u8(0.50) == 153
    assert quantize_snow_u8(3.01) >= 204
    assert quantize_combined_risk_u8(36.0, 0.0, 0.0, 45_000.0) >= 153


def test_gt06_and_gt07_short_trip_exact_multiple_and_voronoi_conservation() -> None:
    # Short 8-mile trip with 25-mile interval -> 2 checkpoints [0.0, 8.0]
    short_raw = RawRouteData(
        coords=((41.0, -104.0), (41.0 + 8.0 / 69.0, -104.0)),
        distance_meters=8.0 * METERS_PER_MILE,
        duration_seconds=600.0,
        source="api_primary",
    )
    cps_short, _ = sample_route_checkpoints(short_raw, interval_miles=25)
    assert [round(c[1], 3) for c in cps_short] == [0.0, 8.0]
    w_short = compute_voronoi_weights([c[1] for c in cps_short])
    assert w_short == [4.0, 4.0]

    # Exact 50.000 mi with 25-mile interval -> [0.0, 25.0, 50.0] (no duplicate endpoint)
    exact_raw = RawRouteData(
        coords=((41.0, -104.0), (41.0 + 50.0 / 69.0, -104.0)),
        distance_meters=50.0 * METERS_PER_MILE,
        duration_seconds=3000.0,
        source="api_primary",
    )
    cps_exact, _ = sample_route_checkpoints(exact_raw, interval_miles=25)
    assert [round(c[1], 3) for c in cps_exact] == [0.0, 25.0, 50.0]

    # Partial trailing 60-mi trip -> [0, 25, 50, 60] => weights [12.5, 25.0, 17.5, 5.0]
    w_60 = compute_voronoi_weights([0.0, 25.0, 50.0, 60.0])
    assert w_60 == [12.5, 25.0, 17.5, 5.0]
    assert math.isclose(sum(w_60), 60.0, rel_tol=1e-9)


def test_gt08_through_gt11_recommendation_cascade_and_departure_advisory() -> None:
    t0 = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    coords_a = ((41.1, -104.8), (41.1, -106.0))
    coords_b = ((41.1, -104.8), (40.5, -106.0))
    raw_a = RawRouteData(coords_a, 100.0 * METERS_PER_MILE, 5000.0, "api_primary", "Route A")
    raw_b = RawRouteData(coords_b, 120.0 * METERS_PER_MILE, 6500.0, "api_alternative", "Route B")

    # GT-08: Route A has 50 mph wind -> Severe (20k load); Route B has 20 mph -> Low
    nodes = [(41.1, -104.8), (41.1, -106.0), (40.5, -106.0)]
    series_severe_a = [
        make_constant_series(t0, wind_mph=50.0),
        make_constant_series(t0, wind_mph=50.0),
        make_constant_series(t0, wind_mph=20.0),
    ]
    eval_a = evaluate_route("rA", "I-80 W", raw_a, t0, 20_000.0, 25, nodes, series_severe_a)
    eval_b = evaluate_route("rB", "I-70 W", raw_b, t0, 20_000.0, 25, nodes, series_severe_a)
    result = recommend_routes([eval_a, eval_b])
    assert result.recommended_route_id == "rB"
    assert result.winning_criterion == "fewest_severe_miles"

    # GT-11: With 38,000 lb load (>30k), Route A escalates to No Travel; Tier 0 chooses passable Route B
    eval_a_heavy = evaluate_route("rA", "I-80 W", raw_a, t0, 38_000.0, 25, nodes, series_severe_a)
    eval_b_heavy = evaluate_route("rB", "I-70 W", raw_b, t0, 38_000.0, 25, nodes, series_severe_a)
    result_nt = recommend_routes([eval_a_heavy, eval_b_heavy])
    assert result_nt.recommended_route_id == "rB"
    assert result_nt.winning_criterion == "safety_no_travel"
    assert eval_a_heavy.risk_summary.no_travel_miles > 0

    # All-impassable variant: storm clears at t = +4h -> DepartureAdvisory suggests +4h
    ts = tuple(t0 + timedelta(hours=h) for h in range(48))
    clearing_winds = tuple(58.0 if h < 4 else 15.0 for h in range(48))
    clearing_series = [
        type(series_severe_a[0])(ts, clearing_winds, clearing_winds, (0.0,) * 48, (0.0,) * 48)
        for _ in nodes
    ]
    eval_a_all = evaluate_route("rA", "I-80 W", raw_a, t0, 38_000.0, 25, nodes, clearing_series)
    eval_b_all = evaluate_route("rB", "I-70 W", raw_b, t0, 38_000.0, 25, nodes, clearing_series)
    res_all = recommend_routes([eval_a_all, eval_b_all], t0, 38_000.0, nodes, clearing_series)
    assert res_all.all_routes_impassable is True
    assert res_all.departure_advisory is not None
    assert res_all.departure_advisory.delay_hours == 4


def test_gt10_sort_key_transitivity_and_tier4_tiebreak() -> None:
    t0 = datetime(2026, 12, 15, 12, 0, tzinfo=UTC)
    r_fast = RawRouteData(
        ((41.0, -104.0), (41.0, -105.0)), 50 * METERS_PER_MILE, 13_800, "api_alternative"
    )
    r_slow = RawRouteData(
        ((41.0, -104.0), (41.5, -105.0)), 52 * METERS_PER_MILE, 15_000, "api_primary"
    )
    nodes = [(41.0, -104.0), (41.0, -105.0), (41.5, -105.0)]
    calm = [make_constant_series(t0, wind_mph=12.0) for _ in nodes]
    e_slow = evaluate_route("slow", "Slow", r_slow, t0, 20_000.0, 25, nodes, calm)
    e_fast = evaluate_route("fast", "Fast", r_fast, t0, 20_000.0, 25, nodes, calm)
    assert route_sort_key(e_fast) < route_sort_key(e_slow)
    rec = recommend_routes([e_slow, e_fast])
    assert rec.recommended_route_id == "fast"
    assert rec.winning_criterion == "shortest_travel_time"


def test_gt12_dst_spring_forward_and_cross_timezone() -> None:
    now_ref = datetime(2026, 3, 7, 18, 0, tzinfo=UTC)
    dep_utc, dep_local, tz_name, warnings = parse_departure_datetime(
        "2026-03-08T02:30:00", 40.7128, -74.0060, now_utc=now_ref
    )
    assert tz_name == "America/New_York"
    assert dep_local.startswith("2026-03-08T03:30:00-04:00")
    assert dep_utc == datetime(2026, 3, 8, 7, 30, tzinfo=UTC)
    assert any("spring-forward" in w.lower() for w in warnings)

    with pytest.raises(DomainValidationError) as past_exc:
        parse_departure_datetime("2026-03-07T08:00:00Z", 40.7128, -74.0060, now_utc=now_ref)
    assert past_exc.value.code == "DEPARTURE_IN_PAST"


def test_gt12_detour_deduplication_and_spur_rejection() -> None:
    primary = RawRouteData(
        coords=((41.14, -104.82), (41.30, -108.00), (40.76, -111.89)),
        distance_meters=420.0 * METERS_PER_MILE,
        duration_seconds=22_000.0,
        source="api_primary",
    )
    near_dup = RawRouteData(
        coords=((41.14, -104.82), (41.31, -108.00), (40.76, -111.89)),
        distance_meters=422.0 * METERS_PER_MILE,
        duration_seconds=22_500.0,
        source="api_alternative",
    )
    north_bypass = RawRouteData(
        coords=((41.14, -104.82), (42.85, -108.00), (40.76, -111.89)),
        distance_meters=490.0 * METERS_PER_MILE,
        duration_seconds=26_000.0,
        source="detour_left",
    )
    south_bypass = RawRouteData(
        coords=((41.14, -104.82), (39.30, -108.00), (40.76, -111.89)),
        distance_meters=510.0 * METERS_PER_MILE,
        duration_seconds=27_000.0,
        source="detour_right",
    )

    deduped = deduplicate_api_routes([primary, near_dup])
    assert len(deduped) == 1

    waypoints = plan_detour_waypoints(primary, wave=1)
    assert len(waypoints) == 4

    final = select_detour_routes(deduped, [near_dup, north_bypass, south_bypass])
    assert len(final) == 3
    assert compute_corridor_overlap(primary.coords, north_bypass.coords, 6.3) < 0.85

    # Out-and-back spur check
    leg1 = ((41.0, -105.0), (41.5, -105.0), (42.0, -105.0))
    leg2 = ((42.0, -105.0), (41.5, -105.0), (41.0, -106.0))
    assert is_out_and_back_spur(leg1, leg2) is True


def test_heatmap_encoder_and_polyline6() -> None:
    # Known polyline6 encoding verification roundtrip sanity
    coords = decode_polyline("_ibE_seK_seK_seK", precision=5)
    assert len(coords) == 2
    assert haversine_miles(coords[0][0], coords[0][1], coords[1][0], coords[1][1]) > 0.0

    t0 = datetime(2026, 12, 15, 15, 0, tzinfo=UTC)
    route_coords = ((41.14, -104.82), (41.30, -108.00), (40.76, -111.89))
    nodes = [(41.14, -104.82), (41.30, -108.00), (40.76, -111.89)]
    series = [make_constant_series(t0, hours=60, wind_mph=46.0) for _ in nodes]
    payload = encode_corridor_heatmap([route_coords], t0, 38_000.0, nodes, series)
    assert payload.hour_count == 49
    assert payload.grid.active_cell_count > 10
    assert payload.grid.width <= 192
    assert payload.grid.height <= 128
    assert len(payload.frames_risk_b64) > 0
