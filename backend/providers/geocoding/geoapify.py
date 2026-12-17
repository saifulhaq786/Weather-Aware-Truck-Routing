"""Geoapify geocoding autocomplete adapter."""

from __future__ import annotations

from django.conf import settings
from domain.timezones import resolve_timezone

from providers.base import GeocodingSuggestion, ProviderError
from providers.http_client import get_http_client, with_transient_retry


class GeoapifyGeocodingProvider:
    """Global geocoding autocomplete adapter using Geoapify."""

    name = "geoapify"

    def __init__(self, api_key: str | None = None) -> None:
        self._api_key = (api_key if api_key is not None else settings.GEOAPIFY_API_KEY).strip()

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def suggest(self, query: str, limit: int = 5) -> list[GeocodingSuggestion]:
        if not self._api_key:
            raise ProviderError(
                "UPSTREAM_CONFIG_MISSING", "GEOAPIFY_API_KEY is not configured.", 502
            )

        client = get_http_client()

        async def _call() -> dict[str, object]:
            resp = await client.get(
                "https://api.geoapify.com/v1/geocode/autocomplete",
                params={
                    "text": query,
                    "limit": limit,
                    "format": "json",
                    "apiKey": self._api_key,
                },
                timeout=3.5,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_GEOCODE_ERROR", "Unexpected Geoapify payload.", 502)
            return payload

        try:
            data = await with_transient_retry(_call)
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_GEOCODE_ERROR", f"Geoapify request failed: {exc}", 502
            ) from exc

        results = data.get("results")
        if not isinstance(results, list):
            return []

        suggestions: list[GeocodingSuggestion] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            lat_raw = item.get("lat")
            lng_raw = item.get("lon")
            if not isinstance(lat_raw, int | float) or not isinstance(lng_raw, int | float):
                continue
            lat = float(lat_raw)
            lng = float(lng_raw)
            city = str(
                item.get("city")
                or item.get("town")
                or item.get("village")
                or item.get("county")
                or item.get("name")
                or ""
            )
            state = str(item.get("state") or "")
            state_code = str(item.get("state_code") or "")
            country = str(item.get("country") or "")
            fallback_parts = [p for p in (city, state_code or state, country) if p]
            label = str(
                item.get("formatted") or item.get("address_line1") or ", ".join(fallback_parts)
            )
            tz_obj = item.get("timezone")
            tz_name = (
                str(tz_obj.get("name"))
                if isinstance(tz_obj, dict) and tz_obj.get("name")
                else resolve_timezone(lat, lng).key
            )
            suggestions.append(
                GeocodingSuggestion(
                    label=label,
                    city=city,
                    state=state,
                    state_code=state_code,
                    lat=lat,
                    lng=lng,
                    timezone_iana=tz_name,
                )
            )
        return suggestions[:limit]

    async def reverse(self, lat: float, lng: float) -> GeocodingSuggestion | None:
        if not self._api_key:
            return None
        client = get_http_client()
        try:
            resp = await client.get(
                "https://api.geoapify.com/v1/geocode/reverse",
                params={"lat": lat, "lon": lng, "format": "json", "apiKey": self._api_key},
                timeout=3.0,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception:
            return None

        results = payload.get("results") if isinstance(payload, dict) else None
        if not isinstance(results, list) or not results or not isinstance(results[0], dict):
            return None
        item = results[0]
        city = str(item.get("city") or item.get("town") or item.get("county") or "")
        state = str(item.get("state") or "")
        state_code = str(item.get("state_code") or "")
        country = str(item.get("country") or "")
        fallback_parts = [p for p in (city, state_code or state, country) if p]
        label = str(
            item.get("formatted")
            or item.get("address_line1")
            or ", ".join(fallback_parts)
            or f"{lat:.4f}, {lng:.4f}"
        )
        return GeocodingSuggestion(
            label=label,
            city=city,
            state=state,
            state_code=state_code,
            lat=lat,
            lng=lng,
            timezone_iana=resolve_timezone(lat, lng).key,
        )
