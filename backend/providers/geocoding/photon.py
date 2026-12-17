"""Free global OpenStreetMap geocoding fallback adapter via Photon (Komoot)."""

from __future__ import annotations

from domain.timezones import resolve_timezone

from providers.base import GeocodingSuggestion, ProviderError
from providers.http_client import get_http_client, with_transient_retry


class PhotonGeocodingProvider:
    """Zero-key global street, POI, and city autocomplete fallback via Photon OSM."""

    name = "photon"

    async def suggest(self, query: str, limit: int = 5) -> list[GeocodingSuggestion]:
        client = get_http_client()

        async def _call() -> dict[str, object]:
            resp = await client.get(
                "https://photon.komoot.io/api/",
                params={
                    "q": query,
                    "limit": limit,
                    "lang": "en",
                },
                timeout=3.5,
            )
            resp.raise_for_status()
            payload = resp.json()
            if not isinstance(payload, dict):
                raise ProviderError("UPSTREAM_GEOCODE_ERROR", "Unexpected Photon payload.", 502)
            return payload

        try:
            data = await with_transient_retry(_call)
        except Exception as exc:
            raise ProviderError(
                "UPSTREAM_GEOCODE_ERROR", f"Photon geocoding failed: {exc}", 502
            ) from exc

        features = data.get("features")
        if not isinstance(features, list):
            return []

        suggestions: list[GeocodingSuggestion] = []
        for feature in features:
            if not isinstance(feature, dict):
                continue
            geom = feature.get("geometry")
            props = feature.get("properties")
            if not isinstance(geom, dict) or not isinstance(props, dict):
                continue
            coords = geom.get("coordinates")
            if not isinstance(coords, list) or len(coords) < 2:
                continue
            lng_raw, lat_raw = coords[0], coords[1]
            if not isinstance(lat_raw, int | float) or not isinstance(lng_raw, int | float):
                continue
            lat = float(lat_raw)
            lng = float(lng_raw)

            name = str(props.get("name") or "")
            street = str(props.get("street") or "")
            city = str(props.get("city") or props.get("town") or props.get("village") or name)
            state = str(props.get("state") or "")
            country = str(props.get("country") or "")
            country_code = str(props.get("countrycode") or "")

            parts = [p for p in (name if name != city else street, city, state, country) if p]
            label = ", ".join(dict.fromkeys(parts)) or f"{lat:.4f}, {lng:.4f}"

            suggestions.append(
                GeocodingSuggestion(
                    label=label,
                    city=city,
                    state=state,
                    state_code=country_code,
                    lat=lat,
                    lng=lng,
                    timezone_iana=resolve_timezone(lat, lng).key,
                )
            )
        return suggestions[:limit]

    async def reverse(self, lat: float, lng: float) -> GeocodingSuggestion | None:
        client = get_http_client()
        try:
            resp = await client.get(
                "https://photon.komoot.io/reverse",
                params={"lat": lat, "lon": lng, "lang": "en"},
                timeout=3.0,
            )
            resp.raise_for_status()
            payload = resp.json()
        except Exception:
            return None

        features = payload.get("features") if isinstance(payload, dict) else None
        if not isinstance(features, list) or not features or not isinstance(features[0], dict):
            return None
        props = features[0].get("properties")
        if not isinstance(props, dict):
            return None

        name = str(props.get("name") or "")
        city = str(props.get("city") or props.get("town") or props.get("village") or name)
        state = str(props.get("state") or "")
        country = str(props.get("country") or "")
        country_code = str(props.get("countrycode") or "")
        parts = [p for p in (city or name, state, country) if p]
        label = ", ".join(dict.fromkeys(parts)) or f"{lat:.4f}, {lng:.4f}"
        return GeocodingSuggestion(
            label=label,
            city=city,
            state=state,
            state_code=country_code,
            lat=lat,
            lng=lng,
            timezone_iana=resolve_timezone(lat, lng).key,
        )
