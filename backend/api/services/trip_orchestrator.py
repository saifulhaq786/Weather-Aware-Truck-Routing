"""Async orchestration service coordinating cache, routing, weather, risk, and heatmaps."""

from __future__ import annotations

import asyncio
import hashlib
import math
import time
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from domain.detour import (
    deduplicate_api_routes,
    plan_detour_waypoints,
    select_detour_routes,
)
from domain.geo import resample_route_points
from domain.heatmap_encoder import encode_corridor_heatmap
from domain.models import (
    DomainValidationError,
    HourlyWeatherSeries,
    InstructionAnchor,
    RawRouteData,
    RouteStep,
)
from domain.risk_engine import evaluate_route, recommend_routes
from domain.timezones import parse_departure_datetime, resolve_timezone
from domain.weather_interp import build_adaptive_weather_grid
from providers.base import GeocodingSuggestion, ProviderError
from providers.geocoding.geoapify import GeoapifyGeocodingProvider
from providers.geocoding.open_meteo_geo import OpenMeteoGeocodingProvider
from providers.geocoding.photon import PhotonGeocodingProvider
from providers.geocoding.tomtom_search import TomTomSearchProvider
from providers.resilience import CircuitBreaker, get_cache, get_singleflight
from providers.routing.here import HereRoutingProvider
from providers.routing.osrm import OsrmRoutingProvider
from providers.routing.tomtom import TomTomRoutingProvider
from providers.weather.met_no import MetNoWeatherProvider
from providers.weather.nws import NwsWeatherProvider
from providers.weather.open_meteo import OpenMeteoWeatherProvider

GEOCODE_TTL_SECONDS = 24 * 3600
ROUTE_TTL_SECONDS = 6 * 3600
WEATHER_TTL_SECONDS = 20 * 60
WEATHER_STALE_TTL_SECONDS = 12 * 3600

geocoder_breaker = CircuitBreaker("geocoder")
routing_breaker = CircuitBreaker("routing")
weather_breaker = CircuitBreaker("weather")


def _serialize_raw_route(route: RawRouteData) -> dict[str, Any]:
    return {
        "coords": [[lat, lng] for lat, lng in route.coords],
        "distance_meters": route.distance_meters,
        "duration_seconds": route.duration_seconds,
        "source": route.source,
        "summary_name": route.summary_name,
        "edge_distances_meters": list(route.edge_distances_meters)
        if route.edge_distances_meters is not None
        else None,
        "edge_durations_seconds": list(route.edge_durations_seconds)
        if route.edge_durations_seconds is not None
        else None,
        "instruction_anchors": [
            {
                "point_index": a.point_index,
                "route_offset_meters": a.route_offset_meters,
                "travel_time_seconds": a.travel_time_seconds,
                "road_name": a.road_name,
                "maneuver": a.maneuver,
                "instruction": a.instruction,
                "exit_number": a.exit_number,
            }
            for a in route.instruction_anchors
        ],
        "steps": [
            {
                "distance_meters": s.distance_meters,
                "duration_seconds": s.duration_seconds,
                "coords": [[lat, lng] for lat, lng in s.coords],
                "road_name": s.road_name,
                "maneuver": s.maneuver,
                "instruction": s.instruction,
            }
            for s in route.steps
        ],
    }


def _deserialize_raw_route(data: dict[str, Any]) -> RawRouteData:
    return RawRouteData(
        coords=tuple((float(p[0]), float(p[1])) for p in data["coords"]),
        distance_meters=float(data["distance_meters"]),
        duration_seconds=float(data["duration_seconds"]),
        source=data["source"],
        summary_name=str(data.get("summary_name", "")),
        edge_distances_meters=tuple(float(x) for x in data["edge_distances_meters"])
        if data.get("edge_distances_meters") is not None
        else None,
        edge_durations_seconds=tuple(float(x) for x in data["edge_durations_seconds"])
        if data.get("edge_durations_seconds") is not None
        else None,
        instruction_anchors=tuple(
            InstructionAnchor(
                point_index=int(a["point_index"]),
                route_offset_meters=float(a["route_offset_meters"]),
                travel_time_seconds=float(a["travel_time_seconds"]),
                road_name=str(a.get("road_name", "")),
                maneuver=str(a.get("maneuver", "")),
                instruction=str(a.get("instruction", "")),
                exit_number=str(a.get("exit_number", "")),
            )
            for a in data.get("instruction_anchors", [])
        ),
        steps=tuple(
            RouteStep(
                distance_meters=float(s["distance_meters"]),
                duration_seconds=float(s["duration_seconds"]),
                coords=tuple((float(p[0]), float(p[1])) for p in s.get("coords", [])),
                road_name=str(s.get("road_name", "")),
                maneuver=str(s.get("maneuver", "")),
                instruction=str(s.get("instruction", "")),
            )
            for s in data.get("steps", [])
        ),
    )


def _serialize_weather_series(series: HourlyWeatherSeries) -> dict[str, Any]:
    return {
        "timestamps_utc": [ts.isoformat() for ts in series.timestamps_utc],
        "wind_mph": list(series.wind_mph),
        "wind_gust_mph": list(series.wind_gust_mph),
        "rain_in_hr": list(series.rain_in_hr),
        "snow_in_hr": list(series.snow_in_hr),
        "wind_semantics": series.wind_semantics,
        "precip_semantics": series.precip_semantics,
        "snow_source_type": series.snow_source_type,
        "wind_direction_deg": list(series.wind_direction_deg),
        "temperature_f": list(series.temperature_f),
        "visibility_miles": list(series.visibility_miles),
    }


def _deserialize_weather_series(data: dict[str, Any]) -> HourlyWeatherSeries:
    return HourlyWeatherSeries(
        timestamps_utc=tuple(
            datetime.fromisoformat(s).astimezone(UTC) for s in data["timestamps_utc"]
        ),
        wind_mph=tuple(float(x) for x in data["wind_mph"]),
        wind_gust_mph=tuple(float(x) for x in data["wind_gust_mph"]),
        rain_in_hr=tuple(float(x) for x in data["rain_in_hr"]),
        snow_in_hr=tuple(float(x) for x in data["snow_in_hr"]),
        wind_semantics=data.get("wind_semantics", "instantaneous"),
        precip_semantics=data.get("precip_semantics", "preceding_hour_sum"),
        snow_source_type=data.get("snow_source_type", "direct_depth"),
        wind_direction_deg=tuple(float(x) for x in data.get("wind_direction_deg", ())),
        temperature_f=tuple(float(x) for x in data.get("temperature_f", ())),
        visibility_miles=tuple(float(x) for x in data.get("visibility_miles", ())),
    )


async def get_health_status() -> dict[str, object]:
    """Return service liveness, Redis/LocMem fallback state, and circuit breaker states."""
    cache = get_cache()
    redis_client = cache._get_redis()
    redis_status = "fallback_locmem"
    if redis_client is not None:
        try:
            await redis_client.ping()
            redis_status = "ok"
        except Exception:
            redis_status = "fallback_locmem"

    return {
        "status": "ok",
        "redis": redis_status,
        "providers": {
            "geocoder": geocoder_breaker.state,
            "routing": routing_breaker.state,
            "weather": weather_breaker.state,
        },
        "version": "1.0.0",
    }


async def suggest_places(query: str, limit: int = 5) -> tuple[str, list[GeocodingSuggestion]]:
    """Autocomplete global places with 24h cache and multi-provider fallback chain."""
    norm = " ".join(query.strip().lower().split())
    q_hash = hashlib.sha256(norm.encode("utf-8")).hexdigest()[:20]
    cache_key = f"geo:v2:{q_hash}:{limit}"
    cache = get_cache()
    cached = await cache.get_json(cache_key)
    if isinstance(cached, dict) and isinstance(cached.get("suggestions"), list):
        return str(cached.get("provider", "cache")), [
            GeocodingSuggestion(**item) for item in cached["suggestions"]
        ]

    async def _fetch() -> tuple[str, list[GeocodingSuggestion]]:
        again = await cache.get_json(cache_key)
        if isinstance(again, dict) and isinstance(again.get("suggestions"), list):
            return str(again.get("provider", "cache")), [
                GeocodingSuggestion(**item) for item in again["suggestions"]
            ]

        geoapify = GeoapifyGeocodingProvider()
        tomtom_search = TomTomSearchProvider()
        open_meteo_geo = OpenMeteoGeocodingProvider()
        photon_geo = PhotonGeocodingProvider()

        providers_chain: list[tuple[Any, bool]] = [
            (geoapify, geoapify.is_configured and geocoder_breaker.allow_request()),
            (tomtom_search, tomtom_search.is_configured),
            (open_meteo_geo, True),
            (photon_geo, True),
        ]

        last_exc: Exception | None = None
        for idx, (provider, enabled) in enumerate(providers_chain):
            if not enabled:
                continue
            try:
                items = await provider.suggest(query.strip(), limit=limit)
                if not items:
                    continue
                if idx == 0:
                    geocoder_breaker.record_success()
                await cache.set_json(
                    cache_key,
                    {
                        "provider": provider.name,
                        "suggestions": [
                            {
                                "label": s.label,
                                "city": s.city,
                                "state": s.state,
                                "state_code": s.state_code,
                                "lat": s.lat,
                                "lng": s.lng,
                                "timezone_iana": s.timezone_iana,
                            }
                            for s in items
                        ],
                    },
                    GEOCODE_TTL_SECONDS,
                )
                return provider.name, items
            except Exception as exc:
                last_exc = exc
                if idx == 0:
                    geocoder_breaker.record_failure()

        if last_exc is not None:
            raise ProviderError("UPSTREAM_GEOCODE_ERROR", f"All geocoders failed: {last_exc}", 502)
        return "none", []

    return await get_singleflight().do(cache_key, _fetch)


async def reverse_place(lat: float, lng: float) -> GeocodingSuggestion:
    """Reverse-geocode map clicks or browser GPS coordinates into place label + IANA TZ."""
    cache_key = f"geo_rev:v1:{lat:.4f}:{lng:.4f}"
    cache = get_cache()
    cached = await cache.get_json(cache_key)
    if isinstance(cached, dict) and "label" in cached:
        return GeocodingSuggestion(**cached)

    async def _fetch() -> GeocodingSuggestion:
        geoapify = GeoapifyGeocodingProvider()
        photon = PhotonGeocodingProvider()

        result: GeocodingSuggestion | None = None
        if geoapify.is_configured:
            result = await geoapify.reverse(lat, lng)
        if result is None:
            result = await photon.reverse(lat, lng)
        if result is None:
            result = GeocodingSuggestion(
                label=f"{lat:.4f}, {lng:.4f}",
                city="",
                state="",
                state_code="",
                lat=lat,
                lng=lng,
                timezone_iana=resolve_timezone(lat, lng).key,
            )

        await cache.set_json(
            cache_key,
            {
                "label": result.label,
                "city": result.city,
                "state": result.state,
                "state_code": result.state_code,
                "lat": result.lat,
                "lng": result.lng,
                "timezone_iana": result.timezone_iana,
            },
            GEOCODE_TTL_SECONDS,
        )
        return result

    return await get_singleflight().do(cache_key, _fetch)


async def _fetch_3_routes_with_fallbacks(
    origin_lat: float,
    origin_lng: float,
    dest_lat: float,
    dest_lng: float,
    departure_utc: datetime,
    load_weight_lbs: float,
    force_refresh: bool = False,
) -> tuple[str, list[RawRouteData], bool]:
    """Retrieve and cache up to 3 genuinely distinct routes using primary/fallback + detours."""
    cache = get_cache()
    dep_hour = departure_utc.astimezone(UTC).strftime("%Y%m%d%H")
    weight_bucket = round(load_weight_lbs / 10_000.0) * 10_000
    rt_key = (
        f"rt:v2:{origin_lat:.4f},{origin_lng:.4f}:"
        f"{dest_lat:.4f},{dest_lng:.4f}:{dep_hour}:{weight_bucket}"
    )

    if not force_refresh:
        cached = await cache.get_json(rt_key)
        if isinstance(cached, dict) and isinstance(cached.get("routes"), list):
            return (
                str(cached.get("provider", "tomtom")),
                [_deserialize_raw_route(r) for r in cached["routes"]],
                True,
            )

    async def _fetch() -> tuple[str, list[RawRouteData], bool]:
        if not force_refresh:
            again = await cache.get_json(rt_key)
            if isinstance(again, dict) and isinstance(again.get("routes"), list):
                return (
                    str(again.get("provider", "tomtom")),
                    [_deserialize_raw_route(r) for r in again["routes"]],
                    True,
                )

        tomtom = TomTomRoutingProvider()
        here = HereRoutingProvider()
        osrm = OsrmRoutingProvider()

        candidates: list[tuple[Any, bool]] = [
            (tomtom, tomtom.is_configured and routing_breaker.allow_request()),
            (here, here.is_configured),
            (osrm, True),
        ]

        chosen_provider: Any = None
        raw_routes: list[RawRouteData] = []
        last_exc: Exception | None = None

        for idx, (provider, enabled) in enumerate(providers := candidates):
            _ = providers
            if not enabled:
                continue
            try:
                raw_routes = await provider.calculate_routes(
                    origin_lat, origin_lng, dest_lat, dest_lng, departure_utc, load_weight_lbs
                )
                if raw_routes:
                    chosen_provider = provider
                    if idx == 0:
                        routing_breaker.record_success()
                    break
            except ProviderError as exc:
                if exc.status_code == 422:
                    raise
                last_exc = exc
                if idx == 0:
                    routing_breaker.record_failure()
            except Exception as exc:
                last_exc = exc
                if idx == 0:
                    routing_breaker.record_failure()

        if chosen_provider is None or not raw_routes:
            raise ProviderError(
                "UPSTREAM_ROUTING_ERROR", f"All routing providers failed: {last_exc}", 502
            )

        distinct = deduplicate_api_routes(raw_routes)

        # If fewer than 3 genuinely distinct routes returned, trigger Wave 1 (and Wave 2 if needed).
        if len(distinct) < 3:
            wave1_specs = plan_detour_waypoints(distinct[0], wave=1)
            wave1_results = await asyncio.gather(
                *(
                    chosen_provider.calculate_via_route(
                        origin_lat,
                        origin_lng,
                        via_lat,
                        via_lng,
                        dest_lat,
                        dest_lng,
                        departure_utc,
                        load_weight_lbs,
                        src,
                    )
                    for src, via_lat, via_lng in wave1_specs
                )
            )
            detour_pool: list[RawRouteData] = [r for r in wave1_results if r is not None]
            distinct = select_detour_routes(distinct, detour_pool, relax_bounds=False)

            if len(distinct) < 3:
                wave2_specs = plan_detour_waypoints(distinct[0], wave=2)
                wave2_results = await asyncio.gather(
                    *(
                        chosen_provider.calculate_via_route(
                            origin_lat,
                            origin_lng,
                            via_lat,
                            via_lng,
                            dest_lat,
                            dest_lng,
                            departure_utc,
                            load_weight_lbs,
                            src,
                        )
                        for src, via_lat, via_lng in wave2_specs
                    )
                )
                detour_pool.extend(r for r in wave2_results if r is not None)
                distinct = select_detour_routes(distinct, detour_pool, relax_bounds=False)
                if len(distinct) < 3:
                    distinct = select_detour_routes(distinct, detour_pool, relax_bounds=True)

        await cache.set_json(
            rt_key,
            {
                "provider": chosen_provider.name,
                "routes": [_serialize_raw_route(r) for r in distinct[:3]],
            },
            ROUTE_TTL_SECONDS,
        )
        return chosen_provider.name, distinct[:3], False

    return await get_singleflight().do(rt_key, _fetch)


def _has_us_corridor_nodes(coords: list[tuple[float, float]]) -> bool:
    """Return True when at least one corridor grid node falls inside NOAA/NWS coverage."""
    return any(17.5 <= lat <= 72.0 and -179.5 <= lng <= -64.0 for lat, lng in coords)


async def _fetch_weather_grid_with_cache(
    nodes: list[tuple[float, float]],
    grid_deg: float,
    forecast_days: int,
    force_refresh: bool = False,
) -> tuple[str, list[HourlyWeatherSeries], int]:
    """Fetch hourly weather for snapped nodes using 20m cache + NWS/MET.no/stale fallback."""
    cache = get_cache()
    now_utc = datetime.now(UTC)
    bucket_slot = (now_utc.minute // 20) * 20
    bucket_tag = f"{now_utc.strftime('%Y%m%d%H')}{bucket_slot:02d}"

    fresh_keys = [
        f"wx:v2:{grid_deg:.2f}:{lat:.3f},{lng:.3f}:{bucket_tag}:d{forecast_days}"
        for lat, lng in nodes
    ]
    stale_keys = [
        f"wx_stale:v2:{grid_deg:.2f}:{lat:.3f},{lng:.3f}:d{forecast_days}" for lat, lng in nodes
    ]

    cached_map = {} if force_refresh else await cache.mget_json(fresh_keys)
    series_by_idx: dict[int, HourlyWeatherSeries] = {}
    miss_indices: list[int] = []

    for idx, key in enumerate(fresh_keys):
        hit = cached_map.get(key)
        if isinstance(hit, dict) and "timestamps_utc" in hit:
            series_by_idx[idx] = _deserialize_weather_series(hit)
        else:
            miss_indices.append(idx)

    cache_hits = len(series_by_idx)
    if not miss_indices:
        return "open_meteo", [series_by_idx[i] for i in range(len(nodes))], cache_hits

    miss_coords = [nodes[i] for i in miss_indices]
    open_meteo = OpenMeteoWeatherProvider()
    nws = NwsWeatherProvider(cache=cache)
    met_no = MetNoWeatherProvider(cache=cache)

    fetched_series: list[HourlyWeatherSeries] | None = None
    source_name = "open_meteo"
    failures: list[str] = []

    if weather_breaker.allow_request():
        try:
            fetched_series = await open_meteo.fetch_hourly_batch(
                miss_coords, forecast_days=forecast_days, past_days=1
            )
            weather_breaker.record_success()
            source_name = "open_meteo"
        except ProviderError as exc:
            failures.append(f"Open-Meteo: {exc.message}")
            if exc.code == "UPSTREAM_WEATHER_RATE_LIMIT":
                weather_breaker.trip(300)
            else:
                weather_breaker.record_failure()
        except Exception as exc:
            failures.append(f"Open-Meteo: {exc}")
            weather_breaker.record_failure()
    else:
        failures.append("Open-Meteo circuit open")

    if fetched_series is None:
        fallbacks: list[Any] = [nws, met_no] if _has_us_corridor_nodes(miss_coords) else [met_no]
        for fb in fallbacks:
            try:
                fetched_series = await fb.fetch_hourly_batch(
                    miss_coords, forecast_days=forecast_days, past_days=1
                )
                source_name = fb.name
                break
            except Exception as exc:
                failures.append(f"{fb.name}: {exc}")

    if fetched_series is None:
        # Try stale-if-error weather cache before surfacing 502
        stale_map = await cache.mget_json([stale_keys[i] for i in miss_indices])
        if len(stale_map) == len(miss_indices):
            fetched_series = [
                _deserialize_weather_series(stale_map[stale_keys[i]]) for i in miss_indices
            ]
            source_name = "stale_cache"
        else:
            raise ProviderError(
                "UPSTREAM_WEATHER_ERROR",
                f"Weather providers unavailable ({'; '.join(failures)}).",
                502,
            )

    fresh_items: dict[str, Any] = {}
    stale_items: dict[str, Any] = {}
    for idx, series in zip(miss_indices, fetched_series, strict=True):
        series_by_idx[idx] = series
        serialized = _serialize_weather_series(series)
        fresh_items[fresh_keys[idx]] = serialized
        stale_items[stale_keys[idx]] = serialized

    await asyncio.gather(
        cache.mset_json(fresh_items, WEATHER_TTL_SECONDS),
        cache.mset_json(stale_items, WEATHER_STALE_TTL_SECONDS),
    )

    return source_name, [series_by_idx[i] for i in range(len(nodes))], cache_hits


def _build_corridor_probe_points(routes: list[RawRouteData]) -> list[tuple[float, float]]:
    """Collect route centerline + +/-30 mi lateral corridor probes for weather grid coverage."""
    probes: list[tuple[float, float]] = []
    for route in routes:
        sampled = resample_route_points(route.coords, min(90, max(12, len(route.coords))))
        for lat, lng in sampled:
            probes.append((lat, lng))
            probes.append((lat + 0.35, lng))
            probes.append((lat - 0.35, lng))
            probes.append((lat, lng + 0.45))
            probes.append((lat, lng - 0.45))
    return probes


async def analyze_trip(
    origin_label: str,
    origin_lat: float,
    origin_lng: float,
    dest_label: str,
    dest_lat: float,
    dest_lng: float,
    departure_raw: str | None,
    load_weight_lbs: float,
    interval_miles: int,
    heatmap_width: int = 192,
    heatmap_height: int = 128,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Execute end-to-end weather-aware route analysis and return serialized API payload."""
    started = time.perf_counter()
    request_id = f"req_{uuid.uuid4().hex[:10]}"

    if interval_miles not in (10, 25, 50):
        raise DomainValidationError("VALIDATION_ERROR", "interval_miles must be 10, 25, or 50.")

    dep_utc, dep_local_iso, dep_tz, tz_warnings = parse_departure_datetime(
        departure_raw, origin_lat, origin_lng
    )

    routing_provider, raw_routes, route_cache_hit = await _fetch_3_routes_with_fallbacks(
        origin_lat,
        origin_lng,
        dest_lat,
        dest_lng,
        dep_utc,
        load_weight_lbs,
        force_refresh=force_refresh,
    )

    # Calculate required Open-Meteo forecast_days dynamically (covering longest ETA + 24h advisory buffer).
    now_utc = datetime.now(UTC)
    today_00_utc = now_utc.replace(hour=0, minute=0, second=0, microsecond=0)
    max_duration_s = max(r.duration_seconds for r in raw_routes)
    max_eta_utc = dep_utc + timedelta(seconds=max_duration_s) + timedelta(hours=24)
    days_ahead = max(1, math.ceil((max_eta_utc - today_00_utc).total_seconds() / 86400.0) + 1)
    forecast_days = max(3, min(16, days_ahead))

    probe_coords = _build_corridor_probe_points(raw_routes)
    grid_deg, grid_nodes = build_adaptive_weather_grid(
        probe_coords, forecast_days=forecast_days, base_max_nodes=80
    )
    alert_probes = resample_route_points(raw_routes[0].coords, 6) if raw_routes else []
    nws_alerts_provider = NwsWeatherProvider(cache=get_cache())

    (weather_source, grid_series, wx_cache_hits), active_alerts = await asyncio.gather(
        _fetch_weather_grid_with_cache(
            grid_nodes, grid_deg, forecast_days, force_refresh=force_refresh
        ),
        nws_alerts_provider.fetch_active_alerts(alert_probes),
    )

    # Ensure distinct, descriptive labels across routes
    seen_labels: dict[str, int] = {}
    evaluated_routes = []
    for idx, raw in enumerate(raw_routes):
        base_label = raw.summary_name.strip() or f"Route {idx + 1}"
        count = seen_labels.get(base_label, 0) + 1
        seen_labels[base_label] = count
        route_label = base_label if count == 1 else f"{base_label} (Alt {count})"

        evaluated_routes.append(
            evaluate_route(
                route_id=f"route_{idx + 1}",
                label=route_label,
                raw=raw,
                departure_utc=dep_utc,
                load_weight_lbs=load_weight_lbs,
                interval_miles=interval_miles,  # type: ignore[arg-type]
                grid_nodes=grid_nodes,
                grid_series=grid_series,
            )
        )

    recommendation = recommend_routes(
        evaluated_routes,
        departure_utc=dep_utc,
        load_weight_lbs=load_weight_lbs,
        grid_nodes=grid_nodes,
        grid_series=grid_series,
        extra_warnings=tz_warnings,
    )

    heatmap = await asyncio.to_thread(
        encode_corridor_heatmap,
        [r.coords for r in raw_routes],
        departure_utc=dep_utc,
        load_weight_lbs=load_weight_lbs,
        grid_nodes=grid_nodes,
        grid_series=grid_series,
        max_width=heatmap_width,
        max_height=heatmap_height,
    )

    compute_ms = round((time.perf_counter() - started) * 1000.0)
    forecast_truncated = any(r.risk_summary.has_uncertain_forecast for r in recommendation.routes)

    return {
        "request_id": request_id,
        "meta": {
            "routing_provider": routing_provider,
            "weather_source": weather_source,
            "weather_grid_deg": grid_deg,
            "weather_nodes_fetched": len(grid_nodes) - wx_cache_hits,
            "cache_hits": {
                "route": route_cache_hit,
                "weather_nodes": wx_cache_hits,
            },
            "compute_ms": compute_ms,
            "forecast_truncated": forecast_truncated,
            "weather_observed_at_utc": datetime.now(UTC),
            "active_alerts_count": len(active_alerts),
        },
        "origin": {"label": origin_label, "lat": origin_lat, "lng": origin_lng},
        "destination": {"label": dest_label, "lat": dest_lat, "lng": dest_lng},
        "departure_utc": dep_utc,
        "departure_local": dep_local_iso,
        "departure_timezone": dep_tz,
        "interval_miles": interval_miles,
        "load_weight_lbs": load_weight_lbs,
        "recommended_route_id": recommendation.recommended_route_id,
        "all_routes_impassable": recommendation.all_routes_impassable,
        "winning_criterion": recommendation.winning_criterion,
        "recommendation_rationale": recommendation.recommendation_rationale,
        "departure_advisory": (
            {
                "delay_hours": recommendation.departure_advisory.delay_hours,
                "suggested_departure_utc": recommendation.departure_advisory.suggested_departure_utc,
                "suggested_departure_local": recommendation.departure_advisory.suggested_departure_local_iso,
                "suggested_route_id": recommendation.departure_advisory.suggested_route_id,
                "expected_no_travel_miles": recommendation.departure_advisory.expected_no_travel_miles,
                "reason": recommendation.departure_advisory.reason,
            }
            if recommendation.departure_advisory is not None
            else None
        ),
        "warnings": list(recommendation.warnings),
        "active_alerts": active_alerts,
        "routes": [
            {
                "route_id": r.route_id,
                "label": r.label,
                "source": r.source,
                "is_recommended": r.is_recommended,
                "recommendation_rank": r.recommendation_rank,
                "recommendation_reason": r.recommendation_reason,
                "eta_tier_used": r.eta_tier_used,
                "total_distance_miles": r.total_distance_miles,
                "duration_seconds": r.duration_seconds,
                "eta_arrival_utc": r.eta_arrival_utc,
                "eta_arrival_local": r.eta_arrival_local_iso,
                "avg_risk_score": r.risk_summary.avg_risk_score,
                "max_risk_level": r.risk_summary.overall_max_risk.code,
                "has_no_travel": not r.risk_summary.is_passable,
                "load_escalated_count": r.risk_summary.load_escalated_count,
                "load_escalated_miles": r.risk_summary.load_escalated_miles,
                "has_uncertain_forecast": r.risk_summary.has_uncertain_forecast,
                "risk_breakdown": {
                    "low_miles": r.risk_summary.low_miles,
                    "moderate_miles": r.risk_summary.moderate_miles,
                    "high_miles": r.risk_summary.high_miles,
                    "severe_miles": r.risk_summary.severe_miles,
                    "no_travel_miles": r.risk_summary.no_travel_miles,
                },
                "geometry_geojson": {
                    "type": "LineString",
                    "coordinates": [(round(lng, 6), round(lat, 6)) for lat, lng in r.coords],
                },
                "directions": [
                    {
                        "step_index": st.step_index,
                        "maneuver": st.maneuver,
                        "instruction": st.instruction,
                        "road_name": st.road_name,
                        "distance_miles": st.distance_miles,
                        "cumulative_miles": st.cumulative_miles,
                        "duration_seconds": st.duration_seconds,
                        "lat": st.lat,
                        "lng": st.lng,
                        "bearing_deg": st.bearing_deg,
                        "eta_local": st.eta_local_iso,
                        "timezone_abbr": st.timezone_abbr,
                        "eta_offset_hours": st.eta_offset_hours,
                        "weather_risk": st.weather_risk,
                        "wind_mph": st.wind_mph,
                        "crosswind_mph": st.crosswind_mph,
                    }
                    for st in r.navigation_steps
                ],
                "checkpoints": [
                    {
                        "checkpoint_index": cp.checkpoint_index,
                        "mile_marker": cp.mile_marker,
                        "segment_miles_weight": cp.segment_miles_weight,
                        "lat": cp.lat,
                        "lng": cp.lng,
                        "eta_utc": cp.eta_utc,
                        "eta_local": cp.eta_local_iso,
                        "eta_offset_hours": cp.eta_offset_hours,
                        "timezone_iana": cp.timezone_iana,
                        "timezone_abbr": cp.timezone_abbr,
                        "wind_mph": cp.weather.wind_mph,
                        "wind_gust_mph": cp.weather.wind_gust_mph,
                        "rain_in_hr": cp.weather.rain_in_hr,
                        "snow_in_hr": cp.weather.snow_in_hr,
                        "weather_status": cp.weather.status,
                        "gust_advisory": cp.weather.gust_advisory,
                        "base_risk": cp.base_risk.code,
                        "final_risk": cp.final_risk.code,
                        "load_escalated": cp.load_escalated,
                        "dominant_hazard": cp.dominant_hazard,
                        "wind_direction_deg": cp.weather.wind_direction_deg,
                        "wind_compass": cp.weather.wind_compass,
                        "route_bearing_deg": cp.route_bearing_deg,
                        "crosswind_mph": cp.crosswind_mph,
                        "temperature_f": cp.weather.temperature_f,
                        "visibility_miles": cp.weather.visibility_miles,
                        "freezing_precip_risk": cp.freezing_precip_risk,
                        "triggered_rules": [
                            {
                                "code": tr.code,
                                "category": tr.category,
                                "from_risk": tr.from_risk,
                                "to_risk": tr.to_risk,
                                "reason": tr.reason,
                            }
                            for tr in cp.triggered_rules
                        ],
                    }
                    for cp in r.checkpoints
                ],
            }
            for r in recommendation.routes
        ],
        "heatmap": {
            "base_utc": heatmap.base_utc,
            "hour_count": heatmap.hour_count,
            "grid": {
                "width": heatmap.grid.width,
                "height": heatmap.grid.height,
                "bbox": heatmap.grid.bbox,
                "merc_y_north": heatmap.grid.merc_y_north,
                "merc_y_south": heatmap.grid.merc_y_south,
                "cell_size_miles": heatmap.grid.cell_size_miles,
                "buffer_miles": heatmap.grid.buffer_miles,
                "active_cell_count": heatmap.grid.active_cell_count,
            },
            "quantization": {
                "scheme": "piecewise_risk_bands_v1",
                "stops": [51, 102, 153, 204],
                "bands": [0, 51, 102, 153, 204, 255],
                "band_labels": ["LOW", "MODERATE", "HIGH", "SEVERE", "NO_TRAVEL"],
                "wind_max_mph": 75.0,
                "rain_max_in_hr": 2.0,
                "snow_max_in_hr": 5.0,
                "wind_stops_mph": [0.0, 25.0, 35.0, 45.0, 55.0, 75.0],
                "rain_stops_in_hr": [0.0, 0.10, 0.25, 0.50, 1.00, 2.00],
                "snow_stops_in_hr": [0.0, 0.5, 1.0, 2.0, 3.0, 5.0],
            },
            "cell_indices_b64": heatmap.cell_indices_b64,
            "feather_alpha_b64": heatmap.feather_alpha_b64,
            "frames_risk_b64": heatmap.frames_risk_b64,
            "frames_wind_b64": heatmap.frames_wind_b64,
            "frames_rain_b64": heatmap.frames_rain_b64,
            "frames_snow_b64": heatmap.frames_snow_b64,
        },
    }
