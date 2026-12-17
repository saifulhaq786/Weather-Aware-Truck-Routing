"""HERE Routing v8 secondary fallback adapter with native Flexible Polyline decoding."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

from django.conf import settings
from domain.models import RawRouteData, RouteSource, RouteStep

from providers.base import ProviderError
from providers.http_client import get_http_client, with_transient_retry

_FLEX_DECODE_TABLE = (
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    62,
    -1,
    -1,
    52,
    53,
    54,
    55,
    56,
    57,
    58,
    59,
    60,
    61,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    -1,
    0,
    1,
    2,
    3,
    4,
    5,
    6,
    7,
    8,
    9,
    10,
    11,
    12,
    13,
    14,
    15,
    16,
    17,
    18,
    19,
    20,
    21,
    22,
    23,
    24,
    25,
    -1,
    -1,
    -1,
    -1,
    63,
    -1,
    26,
    27,
    28,
    29,
    30,
    31,
    32,
    33,
    34,
    35,
    36,
    37,
    38,
    39,
    40,
    41,
    42,
    43,
    44,
    45,
    46,
    47,
    48,
    49,
    50,
    51,
    -1,
    -1,
    -1,
    -1,
    -1,
)


def decode_flexpolyline(encoded: str) -> tuple[tuple[float, float], ...]:
    """Decode HERE v8 Flexible Polyline into (lat, lng) tuples."""
    if not encoded:
        return ()

    idx = 0
    length = len(encoded)

    def _next_unsigned() -> int:
        nonlocal idx
        res = 0
        shift = 0
        while idx < length:
            ch = ord(encoded[idx])
            val = _FLEX_DECODE_TABLE[ch] if ch < 128 else -1
            if val < 0:
                raise ValueError(f"Invalid flexpolyline char at {idx}")
            idx += 1
            res |= (val & 0x1F) << shift
            if (val & 0x20) == 0:
                return res
            shift += 5
        raise ValueError("Truncated flexpolyline")

    def _next_signed() -> int:
        u = _next_unsigned()
        return -(u >> 1) - 1 if (u & 1) else (u >> 1)

    version = _next_unsigned()
    if version != 1:
        raise ValueError(f"Unsupported flexpolyline version: {version}")
    header = _next_unsigned()
    precision = header & 0x0F
    third_dim = (header >> 4) & 0x07
    third_precision = (header >> 7) & 0x0F
    scale = float(10**precision)
    _ = third_precision

    lat = 0
    lng = 0
    coords: list[tuple[float, float]] = []
    while idx < length:
        lat += _next_signed()
        lng += _next_signed()
        if third_dim:
            _ = _next_signed()
        coords.append((lat / scale, lng / scale))
    return tuple(coords)


class HereRoutingProvider:
    """Secondary truck routing adapter using HERE Routing v8."""

    name = "here"

    def __init__(self, api_key: str | None = None) -> None:
        self._api_key = (api_key if api_key is not None else settings.HERE_API_KEY).strip()

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def _fetch_here(
        self,
        origin_lat: float,
        origin_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        alternatives: int,
        via: tuple[float, float] | None = None,
    ) -> dict[str, Any]:
        client = get_http_client()
        min_dep = datetime.now(UTC) + timedelta(seconds=60)
        dep_iso = max(min_dep, departure_utc.astimezone(UTC)).strftime("%Y-%m-%dT%H:%M:%SZ")
        params: list[tuple[str, str | int]] = [
            ("apiKey", self._api_key),
            ("transportMode", "truck"),
            ("origin", f"{origin_lat:.6f},{origin_lng:.6f}"),
            ("destination", f"{dest_lat:.6f},{dest_lng:.6f}"),
            ("departureTime", dep_iso),
            ("alternatives", alternatives),
            ("return", "polyline,summary,actions"),
        ]
        if via is not None:
            params.append(("via", f"{via[0]:.6f},{via[1]:.6f}"))

        async def _call() -> dict[str, Any]:
            resp = await client.get(
                "https://router.hereapi.com/v8/routes",
                params=tuple(params),
                timeout=8.0,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_ROUTING_ERROR", "Unexpected HERE payload.", 502)
            return payload

        return await with_transient_retry(_call)

    def _parse_route(
        self, route_obj: dict[str, Any], source: RouteSource, idx: int
    ) -> RawRouteData | None:
        sections = route_obj.get("sections")
        if not isinstance(sections, list) or not sections:
            return None

        all_coords: list[tuple[float, float]] = []
        total_dist = 0.0
        total_dur = 0.0
        steps: list[RouteStep] = []

        for s_idx, sec in enumerate(sections):
            if not isinstance(sec, dict):
                continue
            poly = sec.get("polyline")
            summary = sec.get("summary")
            if not isinstance(poly, str) or not isinstance(summary, dict):
                continue
            sec_coords = decode_flexpolyline(poly)
            if len(sec_coords) < 2:
                continue
            if s_idx == 0:
                all_coords.extend(sec_coords)
            else:
                all_coords.extend(sec_coords[1:])
            total_dist += float(summary.get("length", 0.0))
            total_dur += float(summary.get("duration", 0.0))

            actions = sec.get("actions")
            if isinstance(actions, list):
                for act in actions:
                    if not isinstance(act, dict):
                        continue
                    act_name = str(act.get("action") or "")
                    act_dir = str(act.get("direction") or "")
                    steps.append(
                        RouteStep(
                            distance_meters=float(act.get("length", 0.0)),
                            duration_seconds=float(act.get("duration", 0.0)),
                            coords=(),
                            road_name=str(
                                act.get("nextRoad", {}).get("name", [{}])[0].get("value", "")
                                if isinstance(act.get("nextRoad"), dict)
                                and act.get("nextRoad", {}).get("name")
                                else ""
                            ),
                            maneuver=f"{act_name}_{act_dir}".strip("_"),
                            instruction=str(act.get("instruction", "")),
                        )
                    )

        if len(all_coords) < 2 or total_dist <= 0.0:
            return None

        return RawRouteData(
            coords=tuple(all_coords),
            distance_meters=total_dist,
            duration_seconds=total_dur,
            source=source,
            summary_name=f"HERE Route {idx + 1}",
            steps=tuple(steps),
        )

    async def calculate_routes(
        self,
        origin_lat: float,
        origin_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        load_weight_lbs: float,
    ) -> list[RawRouteData]:
        _ = load_weight_lbs
        if not self._api_key:
            raise ProviderError("UPSTREAM_CONFIG_MISSING", "HERE_API_KEY is not configured.", 502)
        try:
            data = await self._fetch_here(
                origin_lat, origin_lng, dest_lat, dest_lng, departure_utc, 2
            )
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_ROUTING_ERROR", f"HERE routing failed: {exc}", 502
            ) from exc

        routes_raw = data.get("routes")
        if not isinstance(routes_raw, list) or not routes_raw:
            raise ProviderError("UNROUTABLE_ORIGIN_OR_DEST", "HERE returned no viable routes.", 422)

        out: list[RawRouteData] = []
        for idx, route_obj in enumerate(routes_raw):
            if isinstance(route_obj, dict):
                src: RouteSource = "api_primary" if idx == 0 else "api_alternative"
                parsed = self._parse_route(route_obj, src, idx)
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
        _ = load_weight_lbs
        if not self._api_key:
            return None
        try:
            data = await self._fetch_here(
                origin_lat,
                origin_lng,
                dest_lat,
                dest_lng,
                departure_utc,
                0,
                via=(via_lat, via_lng),
            )
            routes_raw = data.get("routes")
            if isinstance(routes_raw, list) and routes_raw and isinstance(routes_raw[0], dict):
                return self._parse_route(routes_raw[0], source, 0)
        except Exception:
            return None
        return None
