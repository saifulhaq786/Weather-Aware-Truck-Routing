"""Zero-key Open-Meteo geocoding fallback adapter for local evaluation without API keys."""

from __future__ import annotations

from domain.timezones import resolve_timezone

from providers.base import GeocodingSuggestion, ProviderError
from providers.http_client import get_http_client, with_transient_retry


class OpenMeteoGeocodingProvider:
    """Keyless US city/town geocoding fallback via Open-Meteo Geocoding API."""

    name = "open_meteo_geo"

    async def suggest(self, query: str, limit: int = 5) -> list[GeocodingSuggestion]:
        client = get_http_client()
        # Strip trailing state/country suffix (e.g. "Cheyenne, WY") so place lookup matches cleanly.
        search_term = query.split(",")[0].strip() or query.strip()

        async def _call() -> dict[str, object]:
            resp = await client.get(
                "https://geocoding-api.open-meteo.com/v1/search",
                params={
                    "name": search_term,
                    "count": max(limit, 8),
                    "language": "en",
                    "format": "json",
                },
                timeout=3.5,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError(
                    "UPSTREAM_GEOCODE_ERROR", "Unexpected Open-Meteo geocode payload.", 502
                )
            return payload

        try:
            data = await with_transient_retry(_call)
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_GEOCODE_ERROR", f"Open-Meteo Geocoding failed: {exc}", 502
            ) from exc

        results = data.get("results")
        if not isinstance(results, list):
            return []

        suggestions: list[GeocodingSuggestion] = []
        for item in results:
            if not isinstance(item, dict):
                continue
            lat_raw = item.get("latitude")
            lng_raw = item.get("longitude")
            if not isinstance(lat_raw, int | float) or not isinstance(lng_raw, int | float):
                continue
            lat = float(lat_raw)
            lng = float(lng_raw)
            city = str(item.get("name") or "")
            state = str(item.get("admin1") or "")
            tz_name = str(item.get("timezone") or "") or resolve_timezone(lat, lng).key
            country = str(item.get("country") or item.get("country_code") or "")
            label = ", ".join(part for part in (city, state, country) if part)
            suggestions.append(
                GeocodingSuggestion(
                    label=label,
                    city=city,
                    state=state,
                    state_code="",
                    lat=lat,
                    lng=lng,
                    timezone_iana=tz_name,
                )
            )
        return suggestions[:limit]
