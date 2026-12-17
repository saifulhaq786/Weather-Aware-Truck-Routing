"""TomTom Routing API v1 adapter supporting truck weights, alternatives, and coded instructions."""

from __future__ import annotations

from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
from django.conf import settings
from domain.detour import is_out_and_back_spur
from domain.models import InstructionAnchor, RawRouteData, RouteSource

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry


def compute_tomtom_gvw_kg(load_weight_lbs: float) -> int:
    """Convert cargo load (lb) to Class-8 tractor+trailer GVW (kg) capped at 80,000 lb US limit."""
    total_lbs = 35_000.0 + max(0.0, load_weight_lbs)
    return min(36_287, round(total_lbs * 0.45359237))


def clamp_tomtom_depart_at(departure_utc: datetime) -> str:
    """TomTom rejects past departAt timestamps; clamp to >= now + 60s."""
    min_allowed = datetime.now(UTC) + timedelta(seconds=60)
    effective = max(min_allowed, departure_utc.astimezone(UTC))
    return effective.replace(microsecond=0).strftime("%Y-%m-%dT%H:%M:%SZ")


def _extract_highway_label(instructions: list[dict[str, Any]], fallback: str) -> str:
    """Pick the top 1-2 interstate/US highway shields from TomTom instructions."""
    counts: Counter[str] = Counter()
    for inst in instructions:
        nums = inst.get("roadNumbers")
        if isinstance(nums, list):
            for num in nums:
                if isinstance(num, str) and num.strip():
                    counts[num.strip()] += 1
        elif isinstance(inst.get("street"), str) and inst["street"].strip():
            counts[inst["street"].strip()] += 1
    if not counts:
        return fallback
    top = [name for name, _ in counts.most_common(2)]
    return " / ".join(top)


def _parse_tomtom_route(
    route_obj: dict[str, Any], source: RouteSource, fallback_label: str
) -> RawRouteData | None:
    legs_raw = route_obj.get("legs")
    summary = route_obj.get("summary")
    if not isinstance(legs_raw, list) or not legs_raw or not isinstance(summary, dict):
        return None

    coords: list[tuple[float, float]] = []
    leg_coords_list: list[tuple[tuple[float, float], ...]] = []
    leg_end_original_indices: list[int] = []
    total_original_pts = 0

    for leg_idx, leg in enumerate(legs_raw):
        if not isinstance(leg, dict):
            continue
        pts_raw = leg.get("points")
        if not isinstance(pts_raw, list) or len(pts_raw) < 2:
            return None
        leg_pts: list[tuple[float, float]] = []
        for pt in pts_raw:
            if isinstance(pt, dict) and "latitude" in pt and "longitude" in pt:
                leg_pts.append((float(pt["latitude"]), float(pt["longitude"])))
        if len(leg_pts) < 2:
            return None

        leg_coords_list.append(tuple(leg_pts))
        total_original_pts += len(leg_pts)
        leg_end_original_indices.append(total_original_pts - 1)
        if leg_idx == 0:
            coords.extend(leg_pts)
        else:
            coords.extend(leg_pts[1:])

    if len(leg_coords_list) == 2 and is_out_and_back_spur(leg_coords_list[0], leg_coords_list[1]):
        return None

    dist_m = float(summary.get("lengthInMeters", 0.0))
    dur_s = float(summary.get("travelTimeInSeconds", 0.0))
    if len(coords) < 2 or dist_m <= 0.0:
        return None

    anchors: list[InstructionAnchor] = []
    guidance = route_obj.get("guidance")
    inst_list = guidance.get("instructions") if isinstance(guidance, dict) else None
    if isinstance(inst_list, list):
        for inst in inst_list:
            if not isinstance(inst, dict):
                continue
            raw_pt_idx = inst.get("pointIndex")
            offset_m = inst.get("routeOffsetInMeters")
            travel_s = inst.get("travelTimeInSeconds")
            if raw_pt_idx is None or travel_s is None:
                continue
            orig_idx = int(raw_pt_idx)
            # Re-index by subtracting 1 for each leg junction point dropped before orig_idx
            dropped = sum(1 for boundary in leg_end_original_indices[:-1] if orig_idx > boundary)
            adj_idx = max(0, min(len(coords) - 1, orig_idx - dropped))
            road = ""
            nums = inst.get("roadNumbers")
            if isinstance(nums, list) and nums:
                road = str(nums[0])
            elif isinstance(inst.get("street"), str):
                road = inst["street"]
            anchors.append(
                InstructionAnchor(
                    point_index=adj_idx,
                    route_offset_meters=float(offset_m or 0.0),
                    travel_time_seconds=float(travel_s),
                    road_name=road,
                    maneuver=str(inst.get("maneuver") or ""),
                    instruction=str(inst.get("message") or ""),
                    exit_number=str(inst.get("exitNumber") or ""),
                )
            )
        label = _extract_highway_label(
            [i for i in inst_list if isinstance(i, dict)], fallback_label
        )
    else:
        label = fallback_label

    return RawRouteData(
        coords=tuple(coords),
        distance_meters=dist_m,
        duration_seconds=dur_s,
        source=source,
        summary_name=label,
        instruction_anchors=tuple(anchors),
    )


class TomTomRoutingProvider:
    """Primary 3-route truck routing adapter using TomTom Routing API v1."""

    name = "tomtom"

    def __init__(self, api_key: str | None = None) -> None:
        self._api_key = (api_key if api_key is not None else settings.TOMTOM_API_KEY).strip()

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def _request_tomtom(
        self,
        waypoints_str: str,
        travel_mode: str,
        max_alternatives: int,
        departure_utc: datetime,
        load_weight_lbs: float,
    ) -> dict[str, Any]:
        client = get_http_client()
        params: dict[str, str | int | float] = {
            "key": self._api_key,
            "travelMode": travel_mode,
            "routeType": "fastest",
            "traffic": "true",
            "departAt": clamp_tomtom_depart_at(departure_utc),
            "computeTravelTimeFor": "all",
            "instructionsType": "text",
            "routeRepresentation": "polyline",
        }
        if max_alternatives > 0:
            params["maxAlternatives"] = max_alternatives
            params["alternativeType"] = "anyRoute"
        if travel_mode == "truck":
            params["vehicleCommercial"] = "true"
            params["vehicleHeight"] = 4.11
            params["vehicleWidth"] = 2.59
            params["vehicleLength"] = 21.3
            params["vehicleWeight"] = compute_tomtom_gvw_kg(load_weight_lbs)

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                f"https://api.tomtom.com/routing/1/calculateRoute/{waypoints_str}/json",
                params=params,
                timeout=8.0,
            )
            if resp.status_code == 400:
                body = resp.text
                if "NO_ROUTE_FOUND" in body or "MAP_MATCHING" in body:
                    raise ProviderError(
                        "UNROUTABLE_ORIGIN_OR_DEST",
                        "No drivable truck route found between the specified coordinates.",
                        status_code=422,
                    )
                if "COMPUTE_TIME_LIMIT_EXCEEDED" in body:
                    raise ProviderError("TOMTOM_COMPUTE_LIMIT", body, status_code=504)
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_ROUTING_ERROR", "Unexpected TomTom response.", 502)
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
        if not self._api_key:
            raise ProviderError("UPSTREAM_CONFIG_MISSING", "TOMTOM_API_KEY is not configured.", 502)

        waypoints = f"{origin_lat:.6f},{origin_lng:.6f}:{dest_lat:.6f},{dest_lng:.6f}"
        try:
            data = await self._request_tomtom(waypoints, "truck", 2, departure_utc, load_weight_lbs)
        except ProviderError as exc:
            if exc.code == "TOMTOM_COMPUTE_LIMIT":
                data = await self._request_tomtom(
                    waypoints, "car", 2, departure_utc, load_weight_lbs
                )
            else:
                raise
        except httpx.ReadTimeout:
            # Retry lighter car profile on long-haul truck compute timeout
            try:
                data = await self._request_tomtom(
                    waypoints, "car", 2, departure_utc, load_weight_lbs
                )
            except Exception as exc:
                raise ProviderError(
                    "UPSTREAM_TIMEOUT", f"TomTom routing timed out: {exc}", 504
                ) from exc
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_ROUTING_ERROR", f"TomTom routing failed: {exc}", 502
            ) from exc

        routes_raw = data.get("routes")
        if not isinstance(routes_raw, list) or not routes_raw:
            raise ProviderError(
                "UNROUTABLE_ORIGIN_OR_DEST", "TomTom returned no viable routes.", 422
            )

        parsed: list[RawRouteData] = []
        for idx, route_obj in enumerate(routes_raw):
            if not isinstance(route_obj, dict):
                continue
            src: RouteSource = "api_primary" if idx == 0 else "api_alternative"
            item = _parse_tomtom_route(route_obj, src, f"Route {idx + 1}")
            if item is not None:
                parsed.append(item)
        return parsed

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
        if not self._api_key:
            return None
        waypoints = (
            f"{origin_lat:.6f},{origin_lng:.6f}:"
            f"{via_lat:.6f},{via_lng:.6f}:"
            f"{dest_lat:.6f},{dest_lng:.6f}"
        )
        try:
            data = await self._request_tomtom(waypoints, "truck", 0, departure_utc, load_weight_lbs)
        except ProviderError as exc:
            if exc.code == "TOMTOM_COMPUTE_LIMIT":
                try:
                    data = await self._request_tomtom(
                        waypoints, "car", 0, departure_utc, load_weight_lbs
                    )
                except Exception:
                    return None
            else:
                return None
        except Exception:
            return None

        routes_raw = data.get("routes")
        if not isinstance(routes_raw, list) or not routes_raw:
            return None
        first = routes_raw[0]
        if not isinstance(first, dict):
            return None
        return _parse_tomtom_route(first, source, "Bypass Corridor")
