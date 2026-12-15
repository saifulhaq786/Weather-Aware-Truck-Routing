"""End-to-end Django Ninja ASGI API contract, detour cascade, and gzip budget tests."""

from __future__ import annotations

import gzip
from datetime import UTC, datetime, timedelta
from typing import Any

import httpx
import pytest
import respx
from config.asgi import application
from django.core.management import call_command
from providers.resilience import get_cache


def _encode_polyline6(coords: list[tuple[float, float]]) -> str:
    out: list[str] = []
    prev_lat = 0
    prev_lng = 0
    for lat, lng in coords:
        ilat = round(lat * 1e6)
        ilng = round(lng * 1e6)
        for val in (ilat - prev_lat, ilng - prev_lng):
            v = ~(val << 1) if val < 0 else (val << 1)
            while v >= 0x20:
                out.append(chr((0x20 | (v & 0x1F)) + 63))
                v >>= 5
            out.append(chr(v + 63))
        prev_lat, prev_lng = ilat, ilng
    return "".join(out)


def _open_meteo_batch_response(n: int, dep_utc: datetime) -> list[dict[str, Any]]:
    base = (dep_utc - timedelta(days=1)).replace(minute=0, second=0, microsecond=0)
    hours = 120
    times = [(base + timedelta(hours=h)).strftime("%Y-%m-%dT%H:%M") for h in range(hours)]
    return [
        {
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
                "wind_speed_10m": [16.0] * hours,  # ~35.79 mph High wind -> escalates at >40k lb
                "wind_gusts_10m": [21.0] * hours,
                "rain": [0.0] * hours,
                "showers": [0.0] * hours,
                "snowfall": [0.0] * hours,
            },
        }
        for _ in range(n)
    ]


async def test_health_endpoint_ok() -> None:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://testserver"
    ) as client:
        resp = await client.get("/api/v1/health/")
        docs_resp = await client.get("/api/v1/docs")
    assert resp.status_code == 200
    body = resp.json()
    assert body["status"] == "ok"
    assert "providers" in body
    assert docs_resp.status_code == 200
    assert "swagger" in docs_resp.text.lower()


@respx.mock
async def test_geocode_and_trips_analyze_full_contract_and_gzip_budget(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("GEOAPIFY_API_KEY", "")
    monkeypatch.setenv("TOMTOM_API_KEY", "")
    await get_cache().aclose()

    respx.get("https://geocoding-api.open-meteo.com/v1/search").mock(
        return_value=httpx.Response(
            200,
            json={
                "results": [
                    {
                        "name": "Cheyenne",
                        "admin1": "Wyoming",
                        "latitude": 41.139981,
                        "longitude": -104.820246,
                        "timezone": "America/Denver",
                    }
                ]
            },
        )
    )

    # Primary OSRM returns only 1 route -> triggers Wave 1 perpendicular detours -> 3 routes!
    c_primary = [(41.14, -104.82), (41.30, -108.00), (40.76, -111.89)]
    c_north = [(41.14, -104.82), (42.85, -108.00), (40.76, -111.89)]
    c_south = [(41.14, -104.82), (39.35, -108.00), (40.76, -111.89)]

    def _osrm_mock(request: httpx.Request) -> httpx.Response:
        path = request.url.path
        if ";" in path and path.count(";") == 1:
            return httpx.Response(
                200,
                json={
                    "code": "Ok",
                    "routes": [
                        {
                            "distance": 705_000.0,
                            "duration": 23_760.0,
                            "geometry": _encode_polyline6(c_primary),
                            "legs": [
                                {
                                    "steps": [
                                        {
                                            "distance": 705_000.0,
                                            "duration": 23_760.0,
                                            "ref": "I-80 W",
                                        }
                                    ]
                                }
                            ],
                        }
                    ],
                },
            )
        # 3-point detour call: distinguish north vs south by middle lat in path
        coords_part = path.split("/driving/")[1]
        via_lat = float(coords_part.split(";")[1].split(",")[1])
        chosen = c_north if via_lat > 41.0 else c_south
        ref = "I-84 / US-30" if via_lat > 41.0 else "I-70 W / US-6"
        return httpx.Response(
            200,
            json={
                "code": "Ok",
                "routes": [
                    {
                        "distance": 830_000.0 if via_lat > 41.0 else 860_000.0,
                        "duration": 27_000.0 if via_lat > 41.0 else 28_500.0,
                        "geometry": _encode_polyline6(chosen),
                        "legs": [
                            {"steps": [{"distance": 830_000.0, "duration": 27_000.0, "ref": ref}]}
                        ],
                    }
                ],
            },
        )

    respx.get(url__startswith="https://router.project-osrm.org/route/v1/driving/").mock(
        side_effect=_osrm_mock
    )

    dep_utc = (datetime.now(UTC) + timedelta(hours=1)).replace(minute=0, second=0, microsecond=0)

    def _om_weather_mock(request: httpx.Request) -> httpx.Response:
        import json

        req_json = json.loads(request.content.decode("utf-8"))
        n = len(req_json["latitude"])
        return httpx.Response(200, json=_open_meteo_batch_response(n, dep_utc))

    respx.post("https://api.open-meteo.com/v1/forecast").mock(side_effect=_om_weather_mock)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://testserver"
    ) as client:
        geo_resp = await client.get(
            "/api/v1/geocode/suggest/", params={"q": "Cheyenne", "limit": 5}
        )
        assert geo_resp.status_code == 200
        assert geo_resp.json()["suggestions"][0]["timezone_iana"] == "America/Denver"

        resp = await client.post(
            "/api/v1/trips/analyze/",
            headers={"Accept-Encoding": "gzip"},
            json={
                "origin": {"label": "Cheyenne, WY", "lat": 41.14, "lng": -104.82},
                "destination": {"label": "Salt Lake City, UT", "lat": 40.76, "lng": -111.89},
                "departure_utc": dep_utc.isoformat(),
                "load_weight_lbs": 45_000,
                "interval_miles": 25,
            },
        )

    assert resp.status_code == 200
    gz_size = len(gzip.compress(resp.content))
    assert gz_size <= 102_400

    body = resp.json()
    assert len(body["routes"]) == 3
    assert body["heatmap"]["hour_count"] == 49
    assert body["heatmap"]["quantization"]["stops"] == [51, 102, 153, 204]
    # 35.79 mph wind + 45,000 lb (>40k rule) escalates checkpoints to SEVERE
    assert body["routes"][0]["load_escalated_count"] > 0
    assert body["routes"][0]["max_risk_level"] == "SEVERE"


async def test_validation_error_envelope() -> None:
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=application), base_url="http://testserver"
    ) as client:
        resp = await client.post(
            "/api/v1/trips/analyze/",
            json={
                "origin": {"label": "A", "lat": 41.14, "lng": -104.82},
                "destination": {"label": "B", "lat": 41.14, "lng": -104.82},
                "load_weight_lbs": 30_000,
                "interval_miles": 25,
            },
        )
    assert resp.status_code == 422
    assert resp.json()["error"]["code"] == "VALIDATION_ERROR"


def test_export_openapi_management_command(tmp_path: Any) -> None:
    out_file = tmp_path / "openapi.json"
    call_command("export_openapi", output=str(out_file))
    assert out_file.exists()
    assert "/api/v1/trips/analyze/" in out_file.read_text(encoding="utf-8")


async def test_rate_limit_429_returns_retry_after() -> None:
    from api.rate_limit import enforce_rate_limit
    from django.test import RequestFactory

    rf = RequestFactory()
    req = rf.get("/api/v1/geocode/suggest/", REMOTE_ADDR="203.0.113.99")
    for _ in range(3):
        await enforce_rate_limit(req, "test_rl_bucket", limit=3, window_seconds=60)

    with pytest.raises(Exception) as exc_info:
        await enforce_rate_limit(req, "test_rl_bucket", limit=3, window_seconds=60)
    assert getattr(exc_info.value, "retry_after_seconds", None) is not None
