"""Integration tests for TomTom, HERE, OSRM, Open-Meteo, NWS, and Redis failover."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import respx
from providers.geocoding.geoapify import GeoapifyGeocodingProvider
from providers.geocoding.open_meteo_geo import OpenMeteoGeocodingProvider
from providers.geocoding.photon import PhotonGeocodingProvider
from providers.resilience import ResilientCache, normalize_redis_url
from providers.routing.here import HereRoutingProvider
from providers.routing.osrm import OsrmRoutingProvider
from providers.routing.tomtom import (
    TomTomRoutingProvider,
    clamp_tomtom_depart_at,
    compute_tomtom_gvw_kg,
)
from providers.weather.met_no import MetNoWeatherProvider
from providers.weather.nws import NwsWeatherProvider
from providers.weather.open_meteo import OpenMeteoWeatherProvider


def _make_tomtom_payload(
    points: list[tuple[float, float]], dist_m: float, dur_s: float
) -> dict[str, Any]:
    return {
        "routes": [
            {
                "summary": {"lengthInMeters": dist_m, "travelTimeInSeconds": dur_s},
                "legs": [{"points": [{"latitude": lat, "longitude": lng} for lat, lng in points]}],
                "guidance": {
                    "instructions": [
                        {
                            "pointIndex": 0,
                            "routeOffsetInMeters": 0,
                            "travelTimeInSeconds": 0,
                            "roadNumbers": ["I-80"],
                        },
                        {
                            "pointIndex": len(points) - 1,
                            "routeOffsetInMeters": dist_m,
                            "travelTimeInSeconds": dur_s,
                            "roadNumbers": ["I-80"],
                        },
                    ]
                },
            }
        ]
    }


def _make_open_meteo_item(
    hours: int = 72, wind_ms: float = 20.1168, snow_cm: float = 5.08
) -> dict[str, Any]:
    base = datetime(2026, 12, 15, 0, 0, tzinfo=UTC)
    times = [(base + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    return {
        "hourly_units": {
            "time": "iso8601",
            "wind_speed_10m": "m/s",
            "wind_gusts_10m": "m/s",
            "rain": "mm",
            "showers": "mm",
            "snowfall": "cm",
        },
        "hourly": {
            "time": times,
            "wind_speed_10m": [wind_ms] * hours,
            "wind_gusts_10m": [wind_ms * 1.2] * hours,
            "rain": [1.0] * hours,
            "showers": [1.54] * hours,
            "snowfall": [snow_cm] * hours,
        },
    }


def test_tomtom_weight_and_past_departure_clamps() -> None:
    assert compute_tomtom_gvw_kg(0.0) == 15_876  # 35,000 lb tare
    assert compute_tomtom_gvw_kg(38_000.0) == 33_112
    assert compute_tomtom_gvw_kg(60_000.0) == 36_287  # 80,000 lb legal cap

    past = datetime.now(UTC) - timedelta(hours=2)
    clamped = datetime.fromisoformat(clamp_tomtom_depart_at(past).replace("Z", "+00:00"))
    assert clamped > datetime.now(UTC) + timedelta(seconds=30)


@respx.mock
async def test_geoapify_extracts_timezone_iana() -> None:
    respx.get("https://api.geoapify.com/v1/geocode/autocomplete").mock(
        return_value=httpx.Response(
            200,
            json={
                "results": [
                    {
                        "formatted": "Cheyenne, WY, USA",
                        "city": "Cheyenne",
                        "state": "Wyoming",
                        "state_code": "WY",
                        "lat": 41.139981,
                        "lon": -104.820246,
                        "timezone": {"name": "America/Denver"},
                    }
                ]
            },
        )
    )
    provider = GeoapifyGeocodingProvider(api_key="test-key")
    suggestions = await provider.suggest("Cheyenne")
    assert len(suggestions) == 1
    assert suggestions[0].timezone_iana == "America/Denver"
    assert suggestions[0].state_code == "WY"


@respx.mock
async def test_global_geocoders_support_international_locations() -> None:
    om_route = respx.get("https://geocoding-api.open-meteo.com/v1/search").mock(
        return_value=httpx.Response(
            200,
            json={
                "results": [
                    {
                        "name": "Munich",
                        "admin1": "Bavaria",
                        "country": "Germany",
                        "country_code": "DE",
                        "latitude": 48.1351,
                        "longitude": 11.5820,
                        "timezone": "Europe/Berlin",
                    }
                ]
            },
        )
    )
    om_geo = OpenMeteoGeocodingProvider()
    om_hits = await om_geo.suggest("Munich")
    assert "countryCode" not in dict(om_route.calls.last.request.url.params)
    assert om_hits[0].label == "Munich, Bavaria, Germany"
    assert om_hits[0].timezone_iana == "Europe/Berlin"

    respx.get("https://photon.komoot.io/api/").mock(
        return_value=httpx.Response(
            200,
            json={
                "features": [
                    {
                        "geometry": {"coordinates": [4.4777, 51.9244]},
                        "properties": {
                            "name": "Port of Rotterdam",
                            "city": "Rotterdam",
                            "state": "South Holland",
                            "country": "Netherlands",
                            "countrycode": "NL",
                        },
                    }
                ]
            },
        )
    )
    photon = PhotonGeocodingProvider()
    photon_hits = await photon.suggest("Rotterdam Port")
    assert len(photon_hits) == 1
    assert photon_hits[0].timezone_iana == "Europe/Amsterdam"
    assert "Rotterdam" in photon_hits[0].label


@respx.mock
async def test_tomtom_compute_timeout_retries_car_profile() -> None:
    route_url = "https://api.tomtom.com/routing/1/calculateRoute/41.140000,-104.820000:40.760000,-111.890000/json"
    call_modes: list[str] = []

    def _handler(request: httpx.Request) -> httpx.Response:
        mode = str(request.url.params.get("travelMode"))
        call_modes.append(mode)
        if mode == "truck":
            return httpx.Response(400, text="COMPUTE_TIME_LIMIT_EXCEEDED")
        return httpx.Response(
            200,
            json=_make_tomtom_payload(
                [(41.14, -104.82), (41.3, -108.0), (40.76, -111.89)], 700_000.0, 24_000.0
            ),
        )

    respx.get(route_url).mock(side_effect=_handler)
    provider = TomTomRoutingProvider(api_key="test-key")
    routes = await provider.calculate_routes(
        41.14, -104.82, 40.76, -111.89, datetime.now(UTC), 35_000.0
    )
    assert call_modes == ["truck", "car"]
    assert len(routes) == 1
    assert routes[0].summary_name == "I-80"


@respx.mock
async def test_open_meteo_single_dict_vs_list_and_nws_fallback() -> None:
    import json

    # Single-location response returns JSON dict instead of list, and timezone must be an array
    route = respx.post("https://api.open-meteo.com/v1/forecast").mock(
        return_value=httpx.Response(200, json=_make_open_meteo_item())
    )
    om = OpenMeteoWeatherProvider()
    res = await om.fetch_hourly_batch([(41.14, -104.82)], forecast_days=3)
    assert len(res) == 1
    assert json.loads(route.calls.last.request.content)["timezone"] == ["GMT"]
    assert res[0].wind_mph[0] == 45.0
    assert res[0].snow_in_hr[0] == 2.0

    # NWS fallback gridpoint expansion
    now_hr = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    valid_t = f"{now_hr.isoformat()}/PT2H"
    respx.get("https://api.weather.gov/points/41.1400,-104.8200").mock(
        return_value=httpx.Response(
            200, json={"properties": {"gridId": "CYS", "gridX": 50, "gridY": 32}}
        )
    )
    respx.get("https://api.weather.gov/gridpoints/CYS/50,32").mock(
        return_value=httpx.Response(
            200,
            json={
                "properties": {
                    "windSpeed": {
                        "uom": "wmoUnit:km_h-1",
                        "values": [{"validTime": valid_t, "value": 72.42048}],
                    },
                    "windGust": {"uom": "wmoUnit:km_h-1", "values": []},
                    "quantitativePrecipitation": {
                        "uom": "wmoUnit:mm",
                        "values": [{"validTime": valid_t, "value": 12.7}],
                    },
                    "snowfallAmount": {"uom": "wmoUnit:mm", "values": []},
                }
            },
        )
    )
    nws = NwsWeatherProvider(cache=ResilientCache(redis_url=""))
    nws_series = await nws.fetch_hourly_batch([(41.14, -104.82)], forecast_days=3)
    assert len(nws_series) == 1
    assert any(w > 44.0 for w in nws_series[0].wind_mph)


async def test_resilient_cache_falls_back_on_broken_redis() -> None:
    cache = ResilientCache(redis_url="redis://127.0.0.1:63999/0")
    await cache.set_json("test:key", {"ok": True}, ttl_seconds=60)
    val = await cache.get_json("test:key")
    assert val == {"ok": True}
    await cache.aclose()

    # Invalid URL scheme (e.g. REST URL) must gracefully fall back instead of crashing 500.
    bad_scheme_cache = ResilientCache(redis_url="https://example.upstash.io")
    assert bad_scheme_cache._get_redis() is None
    await bad_scheme_cache.set_json("test:bad", {"ok": True}, ttl_seconds=60)
    assert await bad_scheme_cache.get_json("test:bad") == {"ok": True}

    assert (
        normalize_redis_url("redis-cli --tls -u redis://default:tok@example.upstash.io:6379")
        == "rediss://default:tok@example.upstash.io:6379"
    )


@respx.mock
async def test_here_and_osrm_adapters_decode_routes() -> None:
    # Valid HERE flexpolyline (precision 5, 2 points: (52.51, 13.40) -> (52.52, 13.41))
    respx.get("https://router.hereapi.com/v8/routes").mock(
        return_value=httpx.Response(
            200,
            json={
                "routes": [
                    {
                        "sections": [
                            {
                                "polyline": "BFoz5xJ67i1B1B7PzIhaxL7Y",
                                "summary": {"length": 50_000, "duration": 2500},
                                "actions": [
                                    {"length": 50_000, "duration": 2500, "instruction": "Go"}
                                ],
                            }
                        ]
                    }
                ]
            },
        )
    )
    here = HereRoutingProvider(api_key="here-key")
    here_routes = await here.calculate_routes(50.1, 8.6, 50.2, 8.7, datetime.now(UTC), 20_000.0)
    assert len(here_routes) == 1
    assert len(here_routes[0].coords) >= 2

    respx.get(
        "https://router.project-osrm.org/route/v1/driving/-104.820000,41.140000;-111.890000,40.760000"
    ).mock(
        return_value=httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [
                    {
                        "distance": 700_000.0,
                        "duration": 23_000.0,
                        "geometry": "_{~xFrts_S??_seK_seK",
                        "legs": [
                            {
                                "steps": [
                                    {"distance": 700_000.0, "duration": 23_000.0, "ref": "I-80 W"}
                                ],
                            }
                        ],
                    }
                ],
            },
        )
    )
    osrm = OsrmRoutingProvider()
    osrm_routes = await osrm.calculate_routes(
        41.14, -104.82, 40.76, -111.89, datetime.now(UTC), 20_000.0
    )
    assert len(osrm_routes) == 1
    assert osrm_routes[0].summary_name == "I-80 W"


@respx.mock
async def test_nws_active_alerts_and_photon_reverse() -> None:
    respx.get("https://api.weather.gov/alerts/active").mock(
        return_value=httpx.Response(
            200,
            json={
                "features": [
                    {
                        "id": "urn:oid:test-alert-1",
                        "properties": {
                            "id": "urn:oid:test-alert-1",
                            "event": "High Wind Warning",
                            "severity": "Severe",
                            "urgency": "Immediate",
                            "headline": "High Wind Warning for Southern Wyoming",
                            "areaDesc": "Carbon; Albany",
                            "expires": "2026-12-18T00:00:00Z",
                        },
                    }
                ]
            },
        )
    )
    nws = NwsWeatherProvider(cache=ResilientCache(redis_url=""))
    alerts = await nws.fetch_active_alerts([(41.7, -107.2), (41.3, -105.6)])
    assert len(alerts) == 1
    assert alerts[0]["event"] == "High Wind Warning"

    respx.get("https://photon.komoot.io/reverse").mock(
        return_value=httpx.Response(
            200,
            json={
                "features": [
                    {
                        "geometry": {"coordinates": [-87.6298, 41.8781]},
                        "properties": {
                            "name": "Chicago",
                            "city": "Chicago",
                            "state": "Illinois",
                            "country": "United States",
                            "countrycode": "US",
                        },
                    }
                ]
            },
        )
    )
    photon = PhotonGeocodingProvider()
    hit = await photon.reverse(41.8781, -87.6298)
    assert hit is not None
    assert "Chicago" in hit.label
    assert hit.timezone_iana == "America/Chicago"


@respx.mock
async def test_open_meteo_429_and_metno_global_fallback() -> None:
    import pytest
    from providers.base import ProviderError

    respx.post("https://api.open-meteo.com/v1/forecast").mock(
        return_value=httpx.Response(
            429,
            json={"error": True, "reason": "Daily API request limit exceeded."},
        )
    )
    om = OpenMeteoWeatherProvider()
    with pytest.raises(ProviderError) as exc_info:
        await om.fetch_hourly_batch([(19.076, 72.8777)], forecast_days=3)
    assert exc_info.value.code == "UPSTREAM_WEATHER_RATE_LIMIT"
    assert "limit exceeded" in exc_info.value.message.lower()

    now_hr = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    respx.get("https://api.met.no/weatherapi/locationforecast/2.0/compact").mock(
        return_value=httpx.Response(
            200,
            json={
                "properties": {
                    "timeseries": [
                        {
                            "time": now_hr.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "data": {
                                "instant": {
                                    "details": {
                                        "air_temperature": 26.0,
                                        "wind_from_direction": 180.0,
                                        "wind_speed": 10.0,
                                    }
                                },
                                "next_1_hours": {
                                    "summary": {"symbol_code": "heavyrain"},
                                    "details": {"precipitation_amount": 5.08},
                                },
                            },
                        },
                        {
                            "time": (now_hr + timedelta(hours=3)).strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "data": {
                                "instant": {
                                    "details": {
                                        "air_temperature": 24.0,
                                        "wind_from_direction": 190.0,
                                        "wind_speed": 12.0,
                                    }
                                },
                                "next_1_hours": {
                                    "summary": {"symbol_code": "cloudy"},
                                    "details": {"precipitation_amount": 0.0},
                                },
                            },
                        },
                    ]
                }
            },
        )
    )
    met_no = MetNoWeatherProvider(cache=ResilientCache(redis_url=""))
    series = await met_no.fetch_hourly_batch([(19.076, 72.8777)], forecast_days=3)
    assert len(series) == 1
    assert series[0].snow_source_type == "swe_estimated"
    assert len(series[0].wind_direction_deg) == len(series[0].timestamps_utc)
    assert any(w > 22.0 for w in series[0].wind_mph)
    assert any(r > 0.19 for r in series[0].rain_in_hr)


@respx.mock
async def test_orchestrator_falls_back_to_metno_when_openmeteo_and_nws_fail(
    monkeypatch: Any,
) -> None:
    from api.services import trip_orchestrator
    from providers.resilience import CircuitBreaker

    fresh_cache = ResilientCache(redis_url="")
    monkeypatch.setattr(trip_orchestrator, "get_cache", lambda: fresh_cache)
    monkeypatch.setattr(trip_orchestrator, "weather_breaker", CircuitBreaker("weather_test"))

    respx.post("https://api.open-meteo.com/v1/forecast").mock(
        return_value=httpx.Response(429, json={"error": True, "reason": "Daily limit exceeded."})
    )
    respx.get(url__regex=r"https://api\.weather\.gov/points/.*").mock(
        return_value=httpx.Response(404, json={"status": 404})
    )
    now_hr = datetime.now(UTC).replace(minute=0, second=0, microsecond=0)
    respx.get("https://api.met.no/weatherapi/locationforecast/2.0/compact").mock(
        return_value=httpx.Response(
            200,
            json={
                "properties": {
                    "timeseries": [
                        {
                            "time": now_hr.strftime("%Y-%m-%dT%H:%M:%SZ"),
                            "data": {
                                "instant": {
                                    "details": {
                                        "air_temperature": 15.0,
                                        "wind_from_direction": 210.0,
                                        "wind_speed": 8.0,
                                    }
                                },
                                "next_1_hours": {
                                    "summary": {"symbol_code": "clearsky_day"},
                                    "details": {"precipitation_amount": 0.0},
                                },
                            },
                        }
                    ]
                }
            },
        )
    )

    source, series_list, _ = await trip_orchestrator._fetch_weather_grid_with_cache(
        [(41.88, -87.63)], grid_deg=0.25, forecast_days=3, force_refresh=True
    )
    assert source == "met_no_fallback"
    assert len(series_list) == 1
    assert series_list[0].wind_mph[0] > 17.0
    assert trip_orchestrator.weather_breaker.state == "open"
