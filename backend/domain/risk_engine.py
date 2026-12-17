"""Exact risk classification, load-weight rules, Voronoi conservation, and route ranking."""

from __future__ import annotations

import math
from datetime import datetime, timedelta

from domain.directions import build_navigation_steps
from domain.geo import METERS_PER_MILE, forward_bearing_rad, sample_route_checkpoints
from domain.models import (
    CheckpointEvaluation,
    DepartureAdvisory,
    DomainValidationError,
    HazardType,
    HourlyWeatherSeries,
    RawRouteData,
    RiskLevel,
    RouteEvaluation,
    RouteRecommendationResult,
    RouteRiskSummary,
    SamplingInterval,
    TriggeredRule,
    WeatherSample,
    WinningCriterion,
)
from domain.timezones import format_checkpoint_eta
from domain.weather_interp import idw_interpolate_series_at_points, idw_sample_checkpoint_weather


def classify_wind(wind_mph: float) -> RiskLevel:
    """Classify sustained wind speed (mph) into continuous gap-free RiskLevel."""
    w = round(max(0.0, wind_mph), 6)
    if w >= 55.0:
        return RiskLevel.NO_TRAVEL
    if w >= 45.0:
        return RiskLevel.SEVERE
    if w >= 35.0:
        return RiskLevel.HIGH
    if w >= 25.0:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_rain(rain_in_hr: float) -> RiskLevel:
    """Classify liquid rain rate (in/hr) into continuous gap-free RiskLevel."""
    r = round(max(0.0, rain_in_hr), 6)
    if r > 1.00:
        return RiskLevel.NO_TRAVEL
    if r >= 0.50:
        return RiskLevel.SEVERE
    if r >= 0.25:
        return RiskLevel.HIGH
    if r >= 0.10:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def classify_snow(snow_in_hr: float) -> RiskLevel:
    """Classify physical snowfall rate (in/hr) into continuous gap-free RiskLevel."""
    s = round(max(0.0, snow_in_hr), 6)
    if s > 3.0:
        return RiskLevel.NO_TRAVEL
    if s >= 2.0:
        return RiskLevel.SEVERE
    if s >= 1.0:
        return RiskLevel.HIGH
    if s >= 0.5:
        return RiskLevel.MODERATE
    return RiskLevel.LOW


def evaluate_checkpoint_risk(
    wind_mph: float,
    rain_in_hr: float,
    snow_in_hr: float,
    load_weight_lbs: float,
    wind_gust_mph: float = 0.0,
) -> tuple[
    RiskLevel,
    RiskLevel,
    RiskLevel,
    RiskLevel,
    RiskLevel,
    bool,
    HazardType,
    tuple[TriggeredRule, ...],
    bool,
]:
    """Evaluate base weather risks, load escalations, dominant hazard, and rule audit trail."""
    if load_weight_lbs < 0.0 or load_weight_lbs > 200_000.0:
        raise DomainValidationError(
            code="INVALID_LOAD_WEIGHT",
            message="Load weight must be between 0 and 200,000 lb.",
        )

    w = round(max(0.0, wind_mph), 6)
    r = round(max(0.0, rain_in_hr), 6)
    s = round(max(0.0, snow_in_hr), 6)
    g = round(max(0.0, wind_gust_mph), 6)

    wind_risk = classify_wind(w)
    rain_risk = classify_rain(r)
    snow_risk = classify_snow(s)
    base_risk = max(wind_risk, rain_risk, snow_risk)

    load_wind_risk = wind_risk
    rules: list[TriggeredRule] = []

    if wind_risk >= RiskLevel.MODERATE:
        rules.append(
            TriggeredRule(
                code=f"WIND_{wind_risk.code}",
                category="wind",
                from_risk=None,
                to_risk=wind_risk.code,
                reason=f"Sustained wind {w:.1f} mph -> {wind_risk.label}",
            )
        )
    if rain_risk >= RiskLevel.MODERATE:
        rules.append(
            TriggeredRule(
                code=f"RAIN_{rain_risk.code}",
                category="rain",
                from_risk=None,
                to_risk=rain_risk.code,
                reason=f"Liquid rain {r:.2f} in/hr -> {rain_risk.label}",
            )
        )
    if snow_risk >= RiskLevel.MODERATE:
        rules.append(
            TriggeredRule(
                code=f"SNOW_{snow_risk.code}",
                category="snow",
                from_risk=None,
                to_risk=snow_risk.code,
                reason=f"Snowfall {s:.2f} in/hr -> {snow_risk.label}",
            )
        )

    # Load Rules: monotonic escalation only; never downgrade Rain/Snow No Travel.
    if w >= 55.0:
        load_wind_risk = RiskLevel.NO_TRAVEL
        rules.append(
            TriggeredRule(
                code="WIND_55_PLUS_NO_TRAVEL",
                category="load",
                from_risk=wind_risk.code,
                to_risk="NO_TRAVEL",
                reason=f"Wind {w:.1f} mph (>=55 mph) -> No Travel for any load",
            )
        )
    elif 45.0 <= w < 55.0 and load_weight_lbs > 30_000.0:
        load_wind_risk = RiskLevel.NO_TRAVEL
        rules.append(
            TriggeredRule(
                code="LOAD_WIND_45_54_OVER_30K",
                category="load",
                from_risk=wind_risk.code,
                to_risk="NO_TRAVEL",
                reason=(
                    f"Wind {w:.1f} mph (45-54) + load {load_weight_lbs:,.0f} lb "
                    "(>30,000 lb) -> Escalated to No Travel"
                ),
            )
        )
    elif 35.0 <= w < 45.0 and load_weight_lbs > 40_000.0:
        load_wind_risk = RiskLevel.SEVERE
        rules.append(
            TriggeredRule(
                code="LOAD_WIND_35_44_OVER_40K",
                category="load",
                from_risk=wind_risk.code,
                to_risk="SEVERE",
                reason=(
                    f"Wind {w:.1f} mph (35-44) + load {load_weight_lbs:,.0f} lb "
                    "(>40,000 lb) -> Escalated to Severe"
                ),
            )
        )

    final_risk = max(base_risk, load_wind_risk)
    load_escalated = final_risk > base_risk

    if final_risk == RiskLevel.LOW:
        dominant: HazardType = "NONE"
    elif load_wind_risk == final_risk and load_wind_risk > max(rain_risk, snow_risk):
        dominant = "WIND"
    elif rain_risk == final_risk and rain_risk >= snow_risk:
        dominant = "RAIN"
    elif snow_risk == final_risk:
        dominant = "SNOW"
    else:
        dominant = "WIND"

    gust_risk = classify_wind(g)
    gust_advisory = g >= 35.0 and gust_risk > final_risk
    if gust_advisory:
        rules.append(
            TriggeredRule(
                code="WIND_GUST_ADVISORY",
                category="advisory",
                from_risk=None,
                to_risk=gust_risk.code,
                reason=f"Advisory: Wind gusts up to {g:.1f} mph (non-escalating)",
            )
        )

    return (
        wind_risk,
        rain_risk,
        snow_risk,
        base_risk,
        final_risk,
        load_escalated,
        dominant,
        tuple(rules),
        gust_advisory,
    )


def compute_voronoi_weights(mile_markers: list[float]) -> list[float]:
    """Partition [0, D] at adjacent checkpoint midpoints so weights sum strictly to D."""
    m = len(mile_markers)
    if m == 0:
        return []
    if m == 1:
        return [0.0]

    weights: list[float] = []
    for k in range(m):
        if k == 0:
            w = (mile_markers[1] - mile_markers[0]) * 0.5
        elif k == m - 1:
            w = (mile_markers[m - 1] - mile_markers[m - 2]) * 0.5
        else:
            w = (mile_markers[k + 1] - mile_markers[k - 1]) * 0.5
        weights.append(max(0.0, w))
    return weights


def summarize_checkpoints(
    checkpoints: tuple[CheckpointEvaluation, ...],
    total_distance_miles: float,
) -> RouteRiskSummary:
    """Aggregate exact Voronoi mileage buckets and distance-weighted average risk score."""
    if not checkpoints:
        return RouteRiskSummary(
            overall_max_risk=RiskLevel.LOW,
            is_passable=True,
            avg_risk_score=1.0,
            low_miles=total_distance_miles,
            moderate_miles=0.0,
            high_miles=0.0,
            severe_miles=0.0,
            no_travel_miles=0.0,
            load_escalated_count=0,
            load_escalated_miles=0.0,
            has_uncertain_forecast=False,
        )

    buckets = {
        RiskLevel.LOW: 0.0,
        RiskLevel.MODERATE: 0.0,
        RiskLevel.HIGH: 0.0,
        RiskLevel.SEVERE: 0.0,
        RiskLevel.NO_TRAVEL: 0.0,
    }
    weighted_sum = 0.0
    max_risk = RiskLevel.LOW
    escalated_count = 0
    escalated_miles = 0.0
    uncertain = False

    for cp in checkpoints:
        buckets[cp.final_risk] += cp.segment_miles_weight
        weighted_sum += cp.segment_miles_weight * int(cp.final_risk)
        if cp.final_risk > max_risk:
            max_risk = cp.final_risk
        if cp.load_escalated:
            escalated_count += 1
            escalated_miles += cp.segment_miles_weight
        if cp.weather.status != "ok":
            uncertain = True

    avg_score = (
        weighted_sum / total_distance_miles
        if total_distance_miles > 1e-9
        else float(int(checkpoints[0].final_risk))
    )
    no_travel_mi = round(buckets[RiskLevel.NO_TRAVEL], 2)

    return RouteRiskSummary(
        overall_max_risk=max_risk,
        is_passable=no_travel_mi == 0.0,
        avg_risk_score=round(avg_score, 3),
        low_miles=round(buckets[RiskLevel.LOW], 2),
        moderate_miles=round(buckets[RiskLevel.MODERATE], 2),
        high_miles=round(buckets[RiskLevel.HIGH], 2),
        severe_miles=round(buckets[RiskLevel.SEVERE], 2),
        no_travel_miles=no_travel_mi,
        load_escalated_count=escalated_count,
        load_escalated_miles=round(escalated_miles, 2),
        has_uncertain_forecast=uncertain,
    )


def route_sort_key(route: RouteEvaluation) -> tuple[float, float, float, float, float, float, str]:
    """Transitive sort key enforcing Tier 0 safety gate + literal 4-tier spec ranking."""
    s = route.risk_summary
    return (
        round(s.no_travel_miles, 2),
        round(s.severe_miles, 2),
        round(s.high_miles, 2),
        round(s.avg_risk_score, 3),
        round(float(route.duration_seconds), 0),
        round(route.total_distance_miles, 2),
        route.route_id,
    )


def _determine_comparison_reason(
    winner: RouteEvaluation, runner_up: RouteEvaluation | None
) -> tuple[WinningCriterion, str]:
    if runner_up is None:
        return (
            "only_route",
            "Only viable driving corridor returned for this origin and destination.",
        )

    ws = winner.risk_summary
    rs = runner_up.risk_summary

    w_nt = round(ws.no_travel_miles, 2)
    r_nt = round(rs.no_travel_miles, 2)
    if w_nt < r_nt:
        if w_nt == 0.0:
            return (
                "safety_no_travel",
                f"Safest passable option: 0.0 No Travel mi ({runner_up.label} has {r_nt:.1f} No Travel mi).",
            )
        return (
            "safety_no_travel",
            f"Least hazardous option (all routes have No Travel segments): {w_nt:.1f} mi vs {r_nt:.1f} mi on {runner_up.label}.",
        )

    w_sev, r_sev = round(ws.severe_miles, 2), round(rs.severe_miles, 2)
    if w_sev < r_sev:
        return (
            "fewest_severe_miles",
            f"Fewest Severe miles ({w_sev:.1f} mi vs {r_sev:.1f} mi on {runner_up.label}).",
        )

    w_hi, r_hi = round(ws.high_miles, 2), round(rs.high_miles, 2)
    if w_hi < r_hi:
        return (
            "fewest_high_miles",
            f"Tied at {w_sev:.1f} Severe mi; fewer High-risk miles ({w_hi:.1f} mi vs {r_hi:.1f} mi on {runner_up.label}).",
        )

    w_avg, r_avg = round(ws.avg_risk_score, 3), round(rs.avg_risk_score, 3)
    if w_avg < r_avg:
        return (
            "lowest_avg_risk",
            f"Tied on Severe/High exposure; lower average risk ({w_avg:.2f} vs {r_avg:.2f} on {runner_up.label}).",
        )

    if w_nt > 0.0:
        return (
            "safety_no_travel",
            f"All routes carry {w_nt:.1f} No Travel mi; shortest exposure duration selected.",
        )

    return (
        "shortest_travel_time",
        f"Tied on weather risk profile; shortest travel time ({winner.duration_seconds // 60} min vs {runner_up.duration_seconds // 60} min on {runner_up.label}).",
    )


def evaluate_route(
    route_id: str,
    label: str,
    raw: RawRouteData,
    departure_utc: datetime,
    load_weight_lbs: float,
    interval_miles: SamplingInterval,
    grid_nodes: list[tuple[float, float]],
    grid_series: list[HourlyWeatherSeries],
) -> RouteEvaluation:
    """Sample checkpoints, interpolate ETA weather, and apply risk/load rules for one route."""
    sampled, eta_tier = sample_route_checkpoints(raw, interval_miles)
    markers = [item[1] for item in sampled]
    weights = compute_voronoi_weights(markers)

    # Batch spatial IDW distance computation per checkpoint, interpolating at each checkpoint's exact ETA.
    checkpoints: list[CheckpointEvaluation] = []
    n_cp = len(sampled)
    for pos, ((idx, mile_marker, lat, lng, elapsed_seconds), seg_weight) in enumerate(
        zip(sampled, weights, strict=True)
    ):
        eta_utc = departure_utc + timedelta(seconds=elapsed_seconds)
        eta_local_iso, tz_iana, tz_abbr = format_checkpoint_eta(eta_utc, lat, lng)
        weather = idw_sample_checkpoint_weather(lat, lng, eta_utc, grid_nodes, grid_series)

        bearing_deg: float | None = None
        if n_cp >= 2:
            if pos < n_cp - 1:
                _, _, next_lat, next_lng, _ = sampled[pos + 1]
                bearing_deg = round(
                    math.degrees(forward_bearing_rad(lat, lng, next_lat, next_lng)) % 360.0, 1
                )
            else:
                _, _, prev_lat, prev_lng, _ = sampled[pos - 1]
                bearing_deg = round(
                    math.degrees(forward_bearing_rad(prev_lat, prev_lng, lat, lng)) % 360.0, 1
                )

        crosswind_mph: float | None = None
        if weather.wind_direction_deg is not None and bearing_deg is not None:
            crosswind_mph = round(
                abs(
                    weather.wind_mph
                    * math.sin(math.radians(weather.wind_direction_deg - bearing_deg))
                ),
                1,
            )

        (
            wind_risk,
            rain_risk,
            snow_risk,
            base_risk,
            final_risk,
            load_escalated,
            dominant_hazard,
            triggered_rules,
            gust_advisory,
        ) = evaluate_checkpoint_risk(
            wind_mph=weather.wind_mph,
            rain_in_hr=weather.rain_in_hr,
            snow_in_hr=weather.snow_in_hr,
            load_weight_lbs=load_weight_lbs,
            wind_gust_mph=weather.wind_gust_mph,
        )

        freezing_precip = (
            weather.temperature_f is not None
            and weather.temperature_f <= 34.0
            and (weather.rain_in_hr > 0.0 or weather.snow_in_hr > 0.0)
        )
        all_rules = list(triggered_rules)
        if freezing_precip and weather.temperature_f is not None:
            all_rules.append(
                TriggeredRule(
                    code="FREEZING_PRECIP_ADVISORY",
                    category="advisory",
                    from_risk=None,
                    to_risk=final_risk.code,
                    reason=(
                        f"Black-ice advisory: {weather.temperature_f:.0f}°F road temp "
                        "with active precipitation"
                    ),
                )
            )
        if crosswind_mph is not None and crosswind_mph >= 25.0 and weather.wind_compass is not None:
            all_rules.append(
                TriggeredRule(
                    code="CROSSWIND_EXPOSURE",
                    category="advisory",
                    from_risk=None,
                    to_risk=final_risk.code,
                    reason=(
                        f"Lateral crosswind: {crosswind_mph:.1f} mph from "
                        f"{weather.wind_compass} ({weather.wind_direction_deg:.0f}°)"
                    ),
                )
            )

        weather_with_adv = WeatherSample(
            wind_mph=weather.wind_mph,
            wind_gust_mph=weather.wind_gust_mph,
            rain_in_hr=weather.rain_in_hr,
            snow_in_hr=weather.snow_in_hr,
            status=weather.status,
            gust_advisory=gust_advisory,
            wind_direction_deg=weather.wind_direction_deg,
            wind_compass=weather.wind_compass,
            temperature_f=weather.temperature_f,
            visibility_miles=weather.visibility_miles,
        )

        checkpoints.append(
            CheckpointEvaluation(
                checkpoint_index=idx,
                mile_marker=round(mile_marker, 2),
                segment_miles_weight=round(seg_weight, 4),
                lat=round(lat, 6),
                lng=round(lng, 6),
                elapsed_seconds=round(elapsed_seconds, 1),
                eta_utc=eta_utc,
                eta_local_iso=eta_local_iso,
                eta_offset_hours=round(elapsed_seconds / 3600.0, 2),
                timezone_iana=tz_iana,
                timezone_abbr=tz_abbr,
                weather=weather_with_adv,
                wind_risk=wind_risk,
                rain_risk=rain_risk,
                snow_risk=snow_risk,
                base_risk=base_risk,
                final_risk=final_risk,
                load_escalated=load_escalated,
                dominant_hazard=dominant_hazard,
                triggered_rules=tuple(all_rules),
                route_bearing_deg=bearing_deg,
                crosswind_mph=crosswind_mph,
                freezing_precip_risk=freezing_precip,
            )
        )

    last_cp = checkpoints[-1]
    cp_tuple = tuple(checkpoints)
    summary = summarize_checkpoints(cp_tuple, sum(cp.segment_miles_weight for cp in cp_tuple))
    nav_steps = build_navigation_steps(raw, label, departure_utc, cp_tuple)
    return RouteEvaluation(
        route_id=route_id,
        label=label,
        source=raw.source,
        recommendation_rank=1,
        is_recommended=False,
        recommendation_reason="",
        total_distance_miles=round(raw.distance_meters / METERS_PER_MILE, 2),
        duration_seconds=round(raw.duration_seconds),
        eta_arrival_utc=last_cp.eta_utc,
        eta_arrival_local_iso=last_cp.eta_local_iso,
        eta_tier_used=eta_tier,
        coords=raw.coords,
        risk_summary=summary,
        checkpoints=cp_tuple,
        navigation_steps=nav_steps,
    )


def _find_departure_advisory(
    evaluated_routes: list[RouteEvaluation],
    departure_utc: datetime,
    load_weight_lbs: float,
    grid_nodes: list[tuple[float, float]],
    grid_series: list[HourlyWeatherSeries],
) -> DepartureAdvisory | None:
    """Scan +1h..+24h offsets in-memory using already-fetched weather data for a passable window."""
    if not evaluated_routes or not grid_series or not grid_series[0].timestamps_utc:
        return None

    # Pre-evaluate every checkpoint across +1..+24h offsets via vectorized IDW per route.
    max_ts = grid_series[0].timestamps_utc[-1]
    for delay_h in range(1, 25):
        candidate_dep = departure_utc + timedelta(hours=delay_h)
        if candidate_dep > max_ts:
            break

        best_candidate: RouteEvaluation | None = None
        for route in evaluated_routes:
            updated_cps: list[CheckpointEvaluation] = []
            # Evaluate each checkpoint at shifted ETA.
            for cp in route.checkpoints:
                shifted_eta = candidate_dep + timedelta(seconds=cp.elapsed_seconds)
                w, g, r, s, h_flags = idw_interpolate_series_at_points(
                    [(cp.lat, cp.lng)], grid_nodes, grid_series, (shifted_eta,)
                )
                if h_flags[0]:
                    updated_cps = []
                    break
                _, _, _, base_r, final_r, esc, dom, rules, gust_adv = evaluate_checkpoint_risk(
                    float(w[0, 0]),
                    float(r[0, 0]),
                    float(s[0, 0]),
                    load_weight_lbs,
                    float(g[0, 0]),
                )
                updated_cps.append(
                    CheckpointEvaluation(
                        checkpoint_index=cp.checkpoint_index,
                        mile_marker=cp.mile_marker,
                        segment_miles_weight=cp.segment_miles_weight,
                        lat=cp.lat,
                        lng=cp.lng,
                        elapsed_seconds=cp.elapsed_seconds,
                        eta_utc=shifted_eta,
                        eta_local_iso=cp.eta_local_iso,
                        eta_offset_hours=cp.eta_offset_hours,
                        timezone_iana=cp.timezone_iana,
                        timezone_abbr=cp.timezone_abbr,
                        weather=WeatherSample(
                            float(w[0, 0]),
                            float(g[0, 0]),
                            float(r[0, 0]),
                            float(s[0, 0]),
                            "ok",
                            gust_adv,
                        ),
                        wind_risk=cp.wind_risk,
                        rain_risk=cp.rain_risk,
                        snow_risk=cp.snow_risk,
                        base_risk=base_r,
                        final_risk=final_r,
                        load_escalated=esc,
                        dominant_hazard=dom,
                        triggered_rules=rules,
                    )
                )
            if not updated_cps:
                continue

            shifted_summary = summarize_checkpoints(
                tuple(updated_cps), sum(cp.segment_miles_weight for cp in updated_cps)
            )
            if shifted_summary.no_travel_miles == 0.0:
                candidate_eval = RouteEvaluation(
                    route_id=route.route_id,
                    label=route.label,
                    source=route.source,
                    recommendation_rank=1,
                    is_recommended=True,
                    recommendation_reason="",
                    total_distance_miles=route.total_distance_miles,
                    duration_seconds=route.duration_seconds,
                    eta_arrival_utc=route.eta_arrival_utc,
                    eta_arrival_local_iso=route.eta_arrival_local_iso,
                    eta_tier_used=route.eta_tier_used,
                    coords=route.coords,
                    risk_summary=shifted_summary,
                    checkpoints=tuple(updated_cps),
                    navigation_steps=route.navigation_steps,
                )
                if best_candidate is None or route_sort_key(candidate_eval) < route_sort_key(
                    best_candidate
                ):
                    best_candidate = candidate_eval

        if best_candidate is not None:
            origin_cp = evaluated_routes[0].checkpoints[0]
            sug_local_iso, _, _ = format_checkpoint_eta(candidate_dep, origin_cp.lat, origin_cp.lng)
            return DepartureAdvisory(
                delay_hours=delay_h,
                suggested_departure_utc=candidate_dep,
                suggested_departure_local_iso=sug_local_iso,
                suggested_route_id=best_candidate.route_id,
                expected_no_travel_miles=0.0,
                reason=(
                    f"Delaying departure by +{delay_h}h clears all No Travel segments "
                    f"along {best_candidate.label}."
                ),
            )
    return None


def recommend_routes(
    evaluated_routes: list[RouteEvaluation],
    departure_utc: datetime | None = None,
    load_weight_lbs: float = 0.0,
    grid_nodes: list[tuple[float, float]] | None = None,
    grid_series: list[HourlyWeatherSeries] | None = None,
    extra_warnings: list[str] | None = None,
) -> RouteRecommendationResult:
    """Rank evaluated routes via Tier 0 safety gate + literal 4-tier comparator."""
    if not evaluated_routes:
        raise DomainValidationError(
            code="UNROUTABLE_ORIGIN_OR_DEST",
            message="No drivable routes available to rank.",
        )

    ordered = sorted(evaluated_routes, key=route_sort_key)
    runner_up = ordered[1] if len(ordered) > 1 else None
    criterion, rationale = _determine_comparison_reason(ordered[0], runner_up)

    final_routes: list[RouteEvaluation] = []
    for idx, route in enumerate(ordered):
        is_rec = idx == 0
        if is_rec:
            reason = rationale
        else:
            _, alt_reason = _determine_comparison_reason(ordered[0], route)
            reason = (
                f"Ranked #{idx + 1}: {route.risk_summary.no_travel_miles:.1f} No Travel mi · "
                f"{route.risk_summary.severe_miles:.1f} Severe mi · "
                f"{route.risk_summary.high_miles:.1f} High mi · "
                f"Avg {route.risk_summary.avg_risk_score:.2f}"
            )
            _ = alt_reason

        final_routes.append(
            RouteEvaluation(
                route_id=route.route_id,
                label=route.label,
                source=route.source,
                recommendation_rank=idx + 1,
                is_recommended=is_rec,
                recommendation_reason=reason,
                total_distance_miles=route.total_distance_miles,
                duration_seconds=route.duration_seconds,
                eta_arrival_utc=route.eta_arrival_utc,
                eta_arrival_local_iso=route.eta_arrival_local_iso,
                eta_tier_used=route.eta_tier_used,
                coords=route.coords,
                risk_summary=route.risk_summary,
                checkpoints=route.checkpoints,
                navigation_steps=route.navigation_steps,
            )
        )

    winner = final_routes[0]
    all_impassable = winner.risk_summary.no_travel_miles > 0.0
    warnings = list(extra_warnings or [])
    if len(final_routes) < 3:
        warnings.append(
            f"Only {len(final_routes)} distinct drivable route(s) exist in this road corridor."
        )
    if any(r.risk_summary.has_uncertain_forecast for r in final_routes):
        warnings.append(
            "One or more later checkpoints extend beyond the available hourly weather forecast horizon."
        )

    advisory: DepartureAdvisory | None = None
    if all_impassable and departure_utc is not None and grid_nodes and grid_series:
        advisory = _find_departure_advisory(
            final_routes, departure_utc, load_weight_lbs, grid_nodes, grid_series
        )

    return RouteRecommendationResult(
        routes=tuple(final_routes),
        recommended_route_id=winner.route_id,
        all_routes_impassable=all_impassable,
        winning_criterion=criterion,
        recommendation_rationale=rationale,
        departure_advisory=advisory,
        warnings=tuple(warnings),
    )
