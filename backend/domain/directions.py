"""Pure-Python turn-by-turn navigation step extraction and fallback synthesis."""

from __future__ import annotations

import math
from bisect import bisect_left
from datetime import datetime, timedelta

from domain.geo import METERS_PER_MILE, forward_bearing_rad, haversine_miles
from domain.models import (
    CheckpointEvaluation,
    ManeuverType,
    NavigationStep,
    RawRouteData,
)
from domain.timezones import format_checkpoint_eta


def normalize_maneuver(raw_maneuver: str) -> ManeuverType:
    """Normalize provider-specific maneuver strings into canonical UI maneuver codes."""
    m = raw_maneuver.strip().lower().replace("-", "_").replace(" ", "_")
    if not m:
        return "straight"
    if "depart" in m or m == "start":
        return "depart"
    if "arrive" in m or m == "waypoint_reached":
        return "arrive"
    if "roundabout" in m or "rotary" in m or "exit_roundabout" in m:
        return "roundabout"
    if "uturn" in m or "u_turn" in m or "make_u" in m:
        return "uturn"
    if "merge" in m:
        return "merge"
    if "fork" in m or "ramp" in m or "take_exit" in m:
        if "left" in m:
            return "fork_left"
        return "fork_right"
    if "slight_left" in m or "bear_left" in m or "keep_left" in m:
        return "slight_left"
    if "slight_right" in m or "bear_right" in m or "keep_right" in m:
        return "slight_right"
    if "sharp_left" in m:
        return "sharp_left"
    if "sharp_right" in m:
        return "sharp_right"
    if "left" in m:
        return "turn_left"
    if "right" in m:
        return "turn_right"
    return "straight"


def _synthesize_instruction(maneuver: ManeuverType, road_name: str, exit_num: str = "") -> str:
    road = road_name.strip()
    suffix = f" onto {road}" if road else ""
    on_suffix = f" on {road}" if road else ""
    exit_part = f" (Exit {exit_num})" if exit_num else ""
    templates: dict[ManeuverType, str] = {
        "depart": f"Depart{on_suffix or ' on starting route'}",
        "arrive": "Arrive at destination",
        "turn_left": f"Turn left{suffix}",
        "turn_right": f"Turn right{suffix}",
        "slight_left": f"Keep left{suffix}{exit_part}",
        "slight_right": f"Keep right{suffix}{exit_part}",
        "sharp_left": f"Make a sharp left{suffix}",
        "sharp_right": f"Make a sharp right{suffix}",
        "merge": f"Merge{suffix}",
        "fork_left": f"Take ramp / fork left{suffix}{exit_part}",
        "fork_right": f"Take ramp / fork right{suffix}{exit_part}",
        "roundabout": f"Navigate roundabout{suffix}",
        "uturn": f"Make a U-turn{suffix}",
        "straight": f"Continue straight{on_suffix}",
    }
    return templates.get(maneuver, f"Continue{on_suffix}")


def _lookahead_bearing_deg(
    coords: tuple[tuple[float, float], ...], start_idx: int, min_lookahead_miles: float = 0.12
) -> float:
    """Compute smooth forward heading exiting start_idx without noisy 1-meter curb jitter."""
    if len(coords) < 2:
        return 0.0
    idx = max(0, min(len(coords) - 2, start_idx))
    lat1, lng1 = coords[idx]
    target_idx = idx + 1
    accum = 0.0
    while target_idx < len(coords):
        lat2, lng2 = coords[target_idx]
        accum += haversine_miles(coords[target_idx - 1][0], coords[target_idx - 1][1], lat2, lng2)
        if accum >= min_lookahead_miles or target_idx == len(coords) - 1:
            if haversine_miles(lat1, lng1, lat2, lng2) > 0.005 or target_idx == len(coords) - 1:
                rad = forward_bearing_rad(lat1, lng1, lat2, lng2)
                return round(math.degrees(rad) % 360.0, 1)
        target_idx += 1
    rad = forward_bearing_rad(
        coords[idx][0], coords[idx][1], coords[idx + 1][0], coords[idx + 1][1]
    )
    return round(math.degrees(rad) % 360.0, 1)


def _match_nearest_checkpoint(
    checkpoints: tuple[CheckpointEvaluation, ...], target_mile: float
) -> CheckpointEvaluation | None:
    if not checkpoints:
        return None
    miles = [cp.mile_marker for cp in checkpoints]
    pos = bisect_left(miles, target_mile)
    if pos == 0:
        return checkpoints[0]
    if pos >= len(checkpoints):
        return checkpoints[-1]
    prev_cp = checkpoints[pos - 1]
    next_cp = checkpoints[pos]
    return (
        prev_cp
        if abs(prev_cp.mile_marker - target_mile) <= abs(next_cp.mile_marker - target_mile)
        else next_cp
    )


def _make_step(
    *,
    step_index: int,
    maneuver: ManeuverType,
    instruction: str,
    road_name: str,
    distance_miles: float,
    cumulative_miles: float,
    duration_seconds: int,
    lat: float,
    lng: float,
    bearing_deg: float,
    elapsed_seconds: float,
    departure_utc: datetime,
    checkpoints: tuple[CheckpointEvaluation, ...],
) -> NavigationStep:
    eta_utc = departure_utc + timedelta(seconds=max(0.0, elapsed_seconds))
    matched_cp = _match_nearest_checkpoint(checkpoints, cumulative_miles)
    if matched_cp is not None:
        eta_local_iso, _, tz_abbr = format_checkpoint_eta(eta_utc, lat, lng)
        weather_risk = matched_cp.final_risk.code
        wind_mph = matched_cp.weather.wind_mph
        crosswind_mph = matched_cp.crosswind_mph
    else:
        eta_local_iso, _, tz_abbr = format_checkpoint_eta(eta_utc, lat, lng)
        weather_risk = "LOW"
        wind_mph = 0.0
        crosswind_mph = None

    return NavigationStep(
        step_index=step_index,
        maneuver=maneuver,
        instruction=instruction,
        road_name=road_name,
        distance_miles=round(max(0.0, distance_miles), 2),
        cumulative_miles=round(max(0.0, cumulative_miles), 2),
        duration_seconds=max(0, duration_seconds),
        lat=round(lat, 6),
        lng=round(lng, 6),
        bearing_deg=round(bearing_deg % 360.0, 1),
        eta_local_iso=eta_local_iso,
        timezone_abbr=tz_abbr,
        eta_offset_hours=round(max(0.0, elapsed_seconds) / 3600.0, 2),
        weather_risk=weather_risk,
        wind_mph=round(wind_mph, 1),
        crosswind_mph=round(crosswind_mph, 1) if crosswind_mph is not None else None,
    )


def _from_anchors(
    raw: RawRouteData, departure_utc: datetime, checkpoints: tuple[CheckpointEvaluation, ...]
) -> list[NavigationStep]:
    anchors = raw.instruction_anchors
    steps: list[NavigationStep] = []
    n = len(anchors)
    for idx, anchor in enumerate(anchors):
        next_anchor = anchors[idx + 1] if idx + 1 < n else None
        dist_m = (
            max(0.0, next_anchor.route_offset_meters - anchor.route_offset_meters)
            if next_anchor is not None
            else 0.0
        )
        dur_s = (
            max(0.0, next_anchor.travel_time_seconds - anchor.travel_time_seconds)
            if next_anchor is not None
            else 0.0
        )
        maneuver = (
            "depart"
            if idx == 0 and not anchor.maneuver
            else "arrive"
            if idx == n - 1 and not anchor.maneuver
            else normalize_maneuver(anchor.maneuver)
        )
        instruction = anchor.instruction.strip() or _synthesize_instruction(
            maneuver, anchor.road_name, anchor.exit_number
        )
        pt_idx = max(0, min(len(raw.coords) - 1, anchor.point_index))
        lat, lng = raw.coords[pt_idx]
        if maneuver == "arrive" and pt_idx > 0:
            bearing = _lookahead_bearing_deg(raw.coords, max(0, pt_idx - 1), 0.01)
        else:
            bearing = _lookahead_bearing_deg(raw.coords, pt_idx)

        steps.append(
            _make_step(
                step_index=idx,
                maneuver=maneuver,
                instruction=instruction,
                road_name=anchor.road_name,
                distance_miles=dist_m / METERS_PER_MILE,
                cumulative_miles=anchor.route_offset_meters / METERS_PER_MILE,
                duration_seconds=round(dur_s),
                lat=lat,
                lng=lng,
                bearing_deg=bearing,
                elapsed_seconds=anchor.travel_time_seconds,
                departure_utc=departure_utc,
                checkpoints=checkpoints,
            )
        )
    return steps


def _point_along_coords(
    coords: tuple[tuple[float, float], ...], fraction: float
) -> tuple[float, float, int]:
    if len(coords) < 2:
        lat, lng = coords[0]
        return lat, lng, 0
    idx = max(0, min(len(coords) - 1, round(fraction * (len(coords) - 1))))
    return coords[idx][0], coords[idx][1], idx


def _from_route_steps(
    raw: RawRouteData, departure_utc: datetime, checkpoints: tuple[CheckpointEvaluation, ...]
) -> list[NavigationStep]:
    steps: list[NavigationStep] = []
    cum_m = 0.0
    cum_s = 0.0
    total_m = max(1.0, raw.distance_meters)
    for idx, st in enumerate(raw.steps):
        if st.coords:
            lat, lng = st.coords[0]
            bearing = _lookahead_bearing_deg(st.coords, 0, 0.03)
        else:
            lat, lng, pt_idx = _point_along_coords(raw.coords, cum_m / total_m)
            bearing = _lookahead_bearing_deg(raw.coords, pt_idx)
        maneuver = "depart" if idx == 0 and not st.maneuver else normalize_maneuver(st.maneuver)
        instruction = st.instruction.strip() or _synthesize_instruction(maneuver, st.road_name)
        steps.append(
            _make_step(
                step_index=idx,
                maneuver=maneuver,
                instruction=instruction,
                road_name=st.road_name,
                distance_miles=st.distance_meters / METERS_PER_MILE,
                cumulative_miles=cum_m / METERS_PER_MILE,
                duration_seconds=round(st.duration_seconds),
                lat=lat,
                lng=lng,
                bearing_deg=bearing,
                elapsed_seconds=cum_s,
                departure_utc=departure_utc,
                checkpoints=checkpoints,
            )
        )
        cum_m += st.distance_meters
        cum_s += st.duration_seconds
    return steps


def _synthesize_from_geometry(
    raw: RawRouteData,
    label: str,
    departure_utc: datetime,
    checkpoints: tuple[CheckpointEvaluation, ...],
) -> list[NavigationStep]:
    """Detect corridor turns (>22 deg heading change) + highway segments when steps are absent."""
    coords = raw.coords
    if len(coords) < 2:
        return []

    total_miles = max(0.1, raw.distance_meters / METERS_PER_MILE)
    cum_miles = [0.0]
    for i in range(1, len(coords)):
        seg = haversine_miles(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1])
        cum_miles.append(cum_miles[-1] + seg)
    geom_total = max(0.05, cum_miles[-1])

    key_indices: list[tuple[int, ManeuverType]] = [(0, "depart")]
    last_added_mile = 0.0
    prev_bearing = _lookahead_bearing_deg(coords, 0, 0.25)

    for i in range(1, len(coords) - 1):
        curr_mile = cum_miles[i] * (total_miles / geom_total)
        if curr_mile - last_added_mile < 3.0:
            continue
        next_bearing = _lookahead_bearing_deg(coords, i, 0.5)
        delta = ((next_bearing - prev_bearing + 540.0) % 360.0) - 180.0
        if abs(delta) >= 24.0:
            maneuver: ManeuverType = (
                "slight_right"
                if 24.0 <= delta < 55.0
                else "turn_right"
                if delta >= 55.0
                else "slight_left"
                if -55.0 < delta <= -24.0
                else "turn_left"
            )
            key_indices.append((i, maneuver))
            last_added_mile = curr_mile
            prev_bearing = next_bearing
        elif curr_mile - last_added_mile >= 55.0:
            key_indices.append((i, "straight"))
            last_added_mile = curr_mile
            prev_bearing = next_bearing

    key_indices.append((len(coords) - 1, "arrive"))

    steps: list[NavigationStep] = []
    for k_idx, (pt_idx, man) in enumerate(key_indices):
        curr_mile = cum_miles[pt_idx] * (total_miles / geom_total)
        next_mile = (
            cum_miles[key_indices[k_idx + 1][0]] * (total_miles / geom_total)
            if k_idx + 1 < len(key_indices)
            else curr_mile
        )
        step_miles = max(0.0, next_mile - curr_mile)
        step_dur = round((step_miles / total_miles) * raw.duration_seconds)
        elapsed = (curr_mile / total_miles) * raw.duration_seconds
        lat, lng = coords[pt_idx]
        bearing = _lookahead_bearing_deg(coords, max(0, pt_idx - 1 if man == "arrive" else pt_idx))
        steps.append(
            _make_step(
                step_index=k_idx,
                maneuver=man,
                instruction=_synthesize_instruction(man, label if man != "arrive" else ""),
                road_name=label if man != "arrive" else "",
                distance_miles=step_miles,
                cumulative_miles=curr_mile,
                duration_seconds=step_dur,
                lat=lat,
                lng=lng,
                bearing_deg=bearing,
                elapsed_seconds=elapsed,
                departure_utc=departure_utc,
                checkpoints=checkpoints,
            )
        )
    return steps


def build_navigation_steps(
    raw: RawRouteData,
    label: str,
    departure_utc: datetime,
    checkpoints: tuple[CheckpointEvaluation, ...],
) -> tuple[NavigationStep, ...]:
    """Produce ordered turn-by-turn navigation steps across TomTom, HERE, OSRM, or geometry."""
    if raw.instruction_anchors:
        steps = _from_anchors(raw, departure_utc, checkpoints)
    elif raw.steps:
        steps = _from_route_steps(raw, departure_utc, checkpoints)
    else:
        steps = _synthesize_from_geometry(raw, label, departure_utc, checkpoints)

    if len(steps) > 140:
        # Preserve Depart, Arrive, all actual turns, and sample intermediate straight stretches.
        compact: list[NavigationStep] = []
        for idx, st in enumerate(steps):
            if (
                idx == 0
                or idx == len(steps) - 1
                or st.maneuver != "straight"
                or st.distance_miles >= 2.0
            ):
                compact.append(
                    NavigationStep(
                        step_index=len(compact),
                        maneuver=st.maneuver,
                        instruction=st.instruction,
                        road_name=st.road_name,
                        distance_miles=st.distance_miles,
                        cumulative_miles=st.cumulative_miles,
                        duration_seconds=st.duration_seconds,
                        lat=st.lat,
                        lng=st.lng,
                        bearing_deg=st.bearing_deg,
                        eta_local_iso=st.eta_local_iso,
                        timezone_abbr=st.timezone_abbr,
                        eta_offset_hours=st.eta_offset_hours,
                        weather_risk=st.weather_risk,
                        wind_mph=st.wind_mph,
                        crosswind_mph=st.crosswind_mph,
                    )
                )
        return tuple(compact)
    return tuple(steps)
