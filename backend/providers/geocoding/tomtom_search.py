"""TomTom Fuzzy Search geocoding fallback adapter."""

from __future__ import annotations

from urllib.parse import quote

from django.conf import settings
from domain.timezones import resolve_timezone

from providers.base import GeocodingSuggestion, ProviderError
from providers.http_client import get_http_client, with_transient_retry


class TomTomSearchProvider:
    """Global geocoding autocomplete adapter using TomTom Fuzzy Search."""

    name = "tomtom_search"

    def __init__(self, api_key: str | None = None) -> None:
        self._api_key = (api_key if api_key is not None else settings.TOMTOM_API_KEY).strip()

    @property
    def is_configured(self) -> bool:
        return bool(self._api_key)

    async def suggest(self, query: str, limit: int = 5) -> list[GeocodingSuggestion]:
        if not self._api_key:
            raise ProviderError("UPSTREAM_CONFIG_MISSING", "TOMTOM_API_KEY is not configured.", 502)

        client = get_http_client()
        encoded_q = quote(query, safe="")

        async def _call() -> dict[str, object]:
            resp = await client.get(
                f"https://api.tomtom.com/search/2/search/{encoded_q}.json",
                params={
                    "typeahead": "true",
                    "limit": limit,
                    "key": self._api_key,
                },
                timeout=3.5,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError(
                    "UPSTREAM_GEOCODE_ERROR", "Unexpected TomTom Search payload.", 502
                )
            return payload

        try:
            data = await with_transient_retry(_call)
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_GEOCODE_ERROR", f"TomTom Search request failed: {exc}", 502
            ) from exc

        results = data.get("results")
        if not isinstance(results, list):
            return []

        suggestions: list[GeocodingSuggestion] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            pos = item.get("position")
            raw_addr = item.get("address")
            addr = raw_addr if isinstance(raw_addr, dict) else {}
            if not isinstance(pos, dict):
                continue
            lat_raw = pos.get("lat")
            lng_raw = pos.get("lon")
            if not isinstance(lat_raw, int | float) or not isinstance(lng_raw, int | float):
                continue
            lat = float(lat_raw)
            lng = float(lng_raw)
            city = str(addr.get("municipality") or addr.get("municipalitySubdivision") or "")
            state = str(addr.get("countrySubdivisionName") or "")
            state_code = str(addr.get("countrySubdivision") or "")
            country = str(addr.get("country") or addr.get("countryCode") or "")
            fallback_parts = [p for p in (city, state_code or state, country) if p]
            label = str(addr.get("freeformAddress") or ", ".join(fallback_parts))
            suggestions.append(
                GeocodingSuggestion(
                    label=label,
                    city=city,
                    state=state,
                    state_code=state_code,
                    lat=lat,
                    lng=lng,
                    timezone_iana=resolve_timezone(lat, lng).key,
                )
            )
        return suggestions[:limit]
