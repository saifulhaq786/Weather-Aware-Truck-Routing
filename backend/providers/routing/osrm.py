"""OSRM routing adapter (keyless fallback for local dev or when TomTom/HERE are unavailable)."""

from __future__ import annotations

from collections import Counter
from datetime import datetime
from typing import Any

from django.conf import settings
from domain.detour import is_out_and_back_spur
from domain.geo import decode_polyline
from domain.models import RawRouteData, RouteSource, RouteStep

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry


def _extract_osrm_label(legs: list[dict[str, Any]], fallback: str) -> str:
    counts: Counter[str] = Counter()
    for leg in legs:
        steps = leg.get("steps")
        if not isinstance(steps, list):
            continue
        for step in steps:
            if not isinstance(step, dict):
                continue
            ref = step.get("ref") or step.get("name")
            dur = float(step.get("duration") or 0.0)
            if isinstance(ref, str) and ref.strip() and dur > 0.0:
                counts[ref.split(";")[0].strip()] += round(dur)
    if not counts:
        return fallback
    return " / ".join(name for name, _ in counts.most_common(2))


def _parse_osrm_route(
    route_obj: dict[str, Any], source: RouteSource, fallback_label: str
) -> RawRouteData | None:
    geom = route_obj.get("geometry")
    if not isinstance(geom, str) or not geom:
        return None
    coords = decode_polyline(geom, precision=6)
    dist_m = float(route_obj.get("distance") or 0.0)
    dur_s = float(route_obj.get("duration") or 0.0)
    if len(coords) < 2 or dist_m <= 0.0:
        return None

    legs_raw = route_obj.get("legs")
    edge_dists: list[float] = []
    edge_durs: list[float] = []
    steps: list[RouteStep] = []
    leg_step_coords: list[tuple[tuple[float, float], ...]] = []

    if isinstance(legs_raw, list):
        for leg in legs_raw:
            if not isinstance(leg, dict):
                continue
            ann = leg.get("annotation")
            if isinstance(ann, dict):
                ds = ann.get("distance")
                ts = ann.get("duration")
                if isinstance(ds, list) and isinstance(ts, list) and len(ds) == len(ts):
                    edge_dists.extend(float(x) for x in ds)
                    edge_durs.extend(float(x) for x in ts)

            raw_steps = leg.get("steps")
            one_leg_pts: list[tuple[float, float]] = []
            if isinstance(raw_steps, list):
                for st in raw_steps:
                    if not isinstance(st, dict):
                        continue
                    st_geom = st.get("geometry")
                    st_coords = (
                        decode_polyline(st_geom, precision=6) if isinstance(st_geom, str) else ()
                    )
                    one_leg_pts.extend(st_coords)
                    raw_man = st.get("maneuver")
                    m_str = ""
                    if isinstance(raw_man, dict):
                        m_type = str(raw_man.get("type") or "")
                        m_mod = str(raw_man.get("modifier") or "")
                        m_str = f"{m_type}_{m_mod}".strip("_")
                    steps.append(
                        RouteStep(
                            distance_meters=float(st.get("distance") or 0.0),
                            duration_seconds=float(st.get("duration") or 0.0),
                            coords=st_coords,
                            road_name=str(st.get("ref") or st.get("name") or ""),
                            maneuver=m_str,
                        )
                    )
            if len(one_leg_pts) >= 2:
                leg_step_coords.append(tuple(one_leg_pts))

        if len(leg_step_coords) == 2 and is_out_and_back_spur(
            leg_step_coords[0], leg_step_coords[1]
        ):
            return None

        label = _extract_osrm_label(
            [leg_item for leg_item in legs_raw if isinstance(leg_item, dict)], fallback_label
        )
    else:
        label = fallback_label

    valid_edges = len(edge_dists) == len(coords) - 1 and len(edge_durs) == len(coords) - 1
    return RawRouteData(
        coords=coords,
        distance_meters=dist_m,
        duration_seconds=dur_s,
        source=source,
        summary_name=label,
        edge_distances_meters=tuple(edge_dists) if valid_edges else None,
        edge_durations_seconds=tuple(edge_durs) if valid_edges else None,
        steps=tuple(steps),
    )


class OsrmRoutingProvider:
    """Fallback routing adapter using OSRM HTTP v1 API."""

    name = "osrm"

    def __init__(self, base_url: str | None = None) -> None:
        self._base_url = (
            (base_url if base_url is not None else settings.OSRM_BASE_URL).strip().rstrip("/")
        )

    async def _fetch_osrm(self, coords_str: str, alternatives: int) -> dict[str, Any]:
        client = get_http_client()

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                f"{self._base_url}/route/v1/driving/{coords_str}",
                params={
                    "alternatives": alternatives,
                    "overview": "full",
                    "geometries": "polyline6",
                    "steps": "true",
                    "annotations": "distance,duration",
                },
                timeout=8.0,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_ROUTING_ERROR", "Unexpected OSRM payload.", 502)
            return payload

        return await with_transient_retry(_call)

    async def calculate_routes(
        self,
        origin_lat: float,
        origin_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        load_weight_lbs: float,
    ) -> list[RawRouteData]:
        _ = (departure_utc, load_weight_lbs)
        coords_str = f"{origin_lng:.6f},{origin_lat:.6f};{dest_lng:.6f},{dest_lat:.6f}"
        try:
            data = await self._fetch_osrm(coords_str, alternatives=3)
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_ROUTING_ERROR", f"OSRM routing failed: {exc}", 502
            ) from exc

        if data.get("code") == "NoRoute":
            raise ProviderError("UNROUTABLE_ORIGIN_OR_DEST", "OSRM found no drivable route.", 422)

        routes_raw = data.get("routes")
        if not isinstance(routes_raw, list) or not routes_raw:
            raise ProviderError("UNROUTABLE_ORIGIN_OR_DEST", "OSRM returned zero routes.", 422)

        out: list[RawRouteData] = []
        for idx, route_obj in enumerate(routes_raw):
            if isinstance(route_obj, dict):
                src: RouteSource = "api_primary" if idx == 0 else "api_alternative"
                parsed = _parse_osrm_route(route_obj, src, f"Route {idx + 1}")
                if parsed is not None:
                    out.append(parsed)
        return out

    async def calculate_via_route(
        self,
        origin_lat: float,
        origin_lng: float,
        via_lat: float,
        via_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        load_weight_lbs: float,
        source: RouteSource,
    ) -> RawRouteData | None:
        _ = (departure_utc, load_weight_lbs)
        coords_str = (
            f"{origin_lng:.6f},{origin_lat:.6f};"
            f"{via_lng:.6f},{via_lat:.6f};"
            f"{dest_lng:.6f},{dest_lat:.6f}"
        )
        try:
            data = await self._fetch_osrm(coords_str, alternatives=0)
            routes_raw = data.get("routes")
            if isinstance(routes_raw, list) and routes_raw and isinstance(routes_raw[0], dict):
                return _parse_osrm_route(routes_raw[0], source, "Bypass Corridor")
        except Exception:
            return None
        return None
