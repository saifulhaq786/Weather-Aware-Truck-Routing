# Weather-Aware Truck Routing — Production Implementation Plan

**Product:** Spotter Weather-Aware Truck Routing (`React 19 + TypeScript + MapLibre GL JS` + `Django 5.2 LTS + Django Ninja`)  
**Objective:** Help commercial truck drivers choose the safest, fastest viable route across 3 routing options by sampling hourly weather along `10 / 25 / 50`-mile checkpoints at each checkpoint's exact ETA, applying wind/rain/snow and cargo-load escalation rules, and rendering a smooth 60fps `0–48h` corridor weather heatmap.  
**Core Engineering Mandate:** *"Prioritize correctness and clarity over extra features."*

---

## Table of Contents
1. [Evaluation Rubric Alignment & Scope Guardrails](#1-evaluation-rubric-alignment--scope-guardrails)
2. [System Architecture & Verified Third-Party API Stack](#2-system-architecture--verified-third-party-api-stack)
3. [Canonical Monorepo Structure & Quality Gates](#3-canonical-monorepo-structure--quality-gates)
4. [REST & OpenAPI Contract (Single Source of Truth)](#4-rest--openapi-contract-single-source-of-truth)
5. [Routing, Risk & Recommendation Engine (40% Pillar)](#5-routing-risk--recommendation-engine-40-pillar)
6. [Frontend, WebGL2 Map & 60fps Corridor Heatmap (40% Pillar)](#6-frontend-webgl2-map--60fps-corridor-heatmap-40-pillar)
7. [Testing, Golden Verification & Performance Strategy (15% Pillar)](#7-testing-golden-verification--performance-strategy-15-pillar)
8. [Hosted Production Deployment & Reliability Plan](#8-hosted-production-deployment--reliability-plan)
9. [Phased Build Roadmap](#9-phased-build-roadmap)
10. [Documentation & Loom Walkthrough Blueprint (5% Pillar)](#10-documentation--loom-walkthrough-blueprint-5-pillar)

---

## 1. Evaluation Rubric Alignment & Scope Guardrails

| Evaluation Weight | Pillar | How This Plan Maximizes the Score |
| :--- | :--- | :--- |
| **40%** | **Routes, Weather, Risk & Recommendation Logic** | Pure-Python domain engine (`backend/domain/`) isolated from HTTP/Django; guaranteed 3 distinct corridors via controlled perpendicular waypoint detours; 4-tier segment-level ETA interpolation (`annotations` / TomTom `InstructionAnchor` / `steps`); Open-Meteo `rain + showers` & `snowfall` (`cm -> in/hr`) unit guards; gap-free continuous threshold intervals; strict `>30k` & `>40k` lb load escalations; exact 1D Voronoi midpoint conservation ($\sum w_k = D$); Tier 0 `No Travel` safety gate + literal 4-tier ranking cascade. |
| **40%** | **UI, Map & Heatmap Smoothness and Performance** | WebGL2 `MapLibre GL JS` (`6.22.0`) + `@vis.gl/react-maplibre` (`8.1.3`) + `OpenFreeMap` vector tiles (`$0`, zero key); preloaded 49-frame Web Mercator sparse `ImageSource` (`<= 75 KB` gzipped) updated in `< 0.2 ms` per `requestAnimationFrame` tick with zero React re-renders and zero network calls during slider scrub; 3 static-filter WebGL LOD checkpoint layers handling ~990 points with zero DOM marker lag; colorblind-safe z-ordered palette. |
| **15%** | **Code Quality** | `import-linter` enforcing 0 Django/HTTP imports in `backend/domain/`; `ruff` (`ASYNC/S/B/UP`), strict `mypy` (`django-stubs` + `pydantic.mypy`), `tsc --noEmit` (`noUncheckedIndexedAccess`), ESLint (`react-hooks` + `jsx-a11y`), `openapi-typescript` schema lock, `gitleaks`, deterministic `GT-01..GT-12` unit tests (`< 0.5s`), `respx` recorded-HTTP integration tests, and Playwright `--use-angle=swiftshader` WebGL performance tests. |
| **5%** | **Documentation & Walkthrough** | Evaluator-first `README.md` (live URL, Mermaid architecture, exact threshold/load tables, single-command setup, verification suite) + structured `7:30` Loom walkthrough script covering live golden scenarios, 60fps heatmap scrub, code/tests, and resilience (with `4:50` cut contingency for Loom free tier). |

### Explicit Scope Exclusions (*Correctness & Clarity Over Extra Features*)
- **No** user auth/accounts, saved route databases, or multi-stop waypoint UI builders.
- **No** custom Dijkstra/A* routing engine or self-hosted OSRM/Valhalla infrastructure.
- **No** Celery task queues, PostGIS/GDAL/`pyproj`/`shapely` C-extension bloat, or hot-path DB queries.
- **No** unrequested Hours-of-Service (HOS) sleep-break distortion that would drift checkpoint ETAs away from the specification's routing travel-time curve.

---

## 2. System Architecture & Verified Third-Party API Stack

### 2.1 End-to-End Architecture

```mermaid
flowchart LR
    UI["React 19 SPA\n(Vite 6 + MapLibre GL JS v6)"] -->|"GET /api/v1/geocode/suggest/\nPOST /api/v1/trips/analyze/"| API["Django 5.2 LTS + Django Ninja 1.8.0\n(Single-Worker Uvicorn ASGI + GZip)"]

    subgraph Backend["Django Async Orchestrator"]
        API --> RL["Sliding-Window Rate Limiter\n(Redis / LocMem Fallback)"]
        API --> ORCH["TripOrchestrator\n(asyncio.gather + Singleflight)"]
        ORCH --> ADPT["Provider Adapters\n(httpx Pool + Circuit Breakers)"]
        ORCH --> DOM["Pure Domain Core (backend/domain/)\nCheckpoints · Risk Engine · NumPy Heatmap"]
        DOM --> TZ["timezonefinder\n(mmap offline IANA)"]
    end

    ORCH <-->|"Multi-Tier TTL Cache\nGeocode 24h · Route 6h · Weather 30m"| REDIS[("Upstash Redis 7\n(+ LocMemCache Failover)")]

    ADPT -->|"Primary Geocode"| GEO["Geoapify Autocomplete\n(3,000/day, No CC)"]
    ADPT -.->|"Fallback Geocode"| TT_GEO["TomTom Fuzzy Search"]
    ADPT -->|"Primary 3-Route Truck"| TT_RT["TomTom Routing v1\n(2,500/day, maxAlternatives=2)"]
    ADPT -.->|"Fallback Route"| HERE_RT["HERE v8 / Waypoint Detours"]
    ADPT -->|"Primary Bulk Weather"| OM["Open-Meteo Forecast POST\n(10k/day, 600/min weighted)"]
    ADPT -.->|"Fallback Weather"| NWS["NOAA / NWS api.weather.gov\n(Deduplicated WFO Grid)"]

    UI -->|"Vector Tiles (No Key)"| OFM["OpenFreeMap CDN\n/styles/dark & /positron"]
```

### 2.2 Selected Third-Party Providers (Zero Credit Card Required)

| Capability | Primary Provider | Free Tier & Rate Limits | Critical Integration Guards | Secondary Fallback |
| :--- | :--- | :--- | :--- | :--- |
| **Geocoding & Autocomplete** | **Geoapify Autocomplete** (`/v1/geocode/autocomplete`) | **3,000 credits/day**, 5 QPS, No CC; explicitly allows caching | Scope `filter=countrycode:us&format=json`; `250–300 ms` frontend debounce (`min_chars=3`); extract `timezone.name` (`timezone_iana`); 24h Redis cache (`~80%+` hit rate). *(Avoids Nominatim/Photon autocomplete bans & Mapbox caching restrictions.)* | **TomTom Fuzzy Search** (`typeahead=true&countrySet=US`) + `timezonefinder` fallback |
| **Truck Routing (3 Options)** | **TomTom Routing v1** (`calculateRoute`) | **2,500 req/day**, 5 QPS, No CC | `travelMode=truck`, `vehicleCommercial=true`, `maxAlternatives=2`, `alternativeType=anyRoute`, `routeType=fastest`, `traffic=true`, `computeTravelTimeFor=all`, `instructionsType=coded`. Separate cargo `load_weight_lbs` from Class-8 GVW: `vehicleWeight = min(36287, round((35000 + load_weight_lbs) * 0.45359237))` kg. Clamp `departAt = max(now_utc + 60s, departure_utc)`. *(Avoids ORS 100 km `alternative_routes` cap & Mapbox 2-route max.)* | `travelMode=car` retry on `COMPUTE_TIME_LIMIT_EXCEEDED` -> **HERE Routing v8** (`alternatives=2`, optional key) + **2-Wave Perpendicular Waypoint Detours** |
| **Weather Forecast (0–48h+)** | **Open-Meteo** (`POST /v1/forecast`) | **10,000 weighted/day**, **600 weighted/min**, 5,000/hr; No CC (CC BY 4.0) | `POST` JSON arrays (`<= 100` coords/chunk, `<= 3` parallel chunks); `hourly=wind_speed_10m,wind_gusts_10m,rain,showers,snowfall`; `timezone=GMT`, `past_days=1`, `forecast_days=3..16`; inspect `hourly_units` (`rain + showers`, `snowfall` `cm/2.54`). Adaptive spatial grid snap protects the 600/min cap. Commercial upgrade: `customer-api.open-meteo.com` (`$29/mo`). | **NOAA / NWS** (`api.weather.gov/points` -> deduplicated `/gridpoints`, `<= 45` nodes, `User-Agent` required) |
| **Basemap Vector Tiles** | **OpenFreeMap** (`/styles/dark`, `/styles/positron`) | **$0**, unlimited, zero keys, commercial-friendly | Native `AttributionControl` + `VITE_MAP_STYLE_FALLBACK` resilience | Inline minimal dark canvas fallback style |

### 2.3 Protecting Open-Meteo's `600 Weighted Calls/Minute` Quota & `< 2.5s` Cold SLA

A naive 2,500-mile trip at 10-mile resolution (~750 checkpoints + ~1,400 heatmap cells = 2,150 points) would trigger an instant `HTTP 429` against Open-Meteo's `600/min` weighted call cap.

1. **Adaptive Spatial Grid Snapping + Weight Budget Guard:**
   - Merge all route checkpoints and a coarse corridor lattice onto snapped `(lat_q, lng_q)` grid nodes starting at `grid_deg = 0.10°` (~6.9 × 5.3 mi, finer than GFS `0.125°`/`0.25°`).
   - Account for Open-Meteo's multi-week weight multiplier when `forecast_days > 7`:
     $$N_{\max} = \left\lfloor \frac{280}{\max(1.0,\; \text{forecast\_days} / 7.0)} \right\rfloor$$
   - If unique nodes exceed $N_{\max}$, step `grid_deg` cleanly (`0.10° -> 0.14° -> 0.18° -> 0.22° -> 0.28°`) until unique nodes $\le N_{\max}$ (`<= 280` for standard `<= 7`-day trips, consuming `< 47%` of 1-minute burst quota).
2. **Multi-Level Cache Decoupling (`Redis 7` + `LocMemCache` Failover):**
   - **L1 Geocode (`24h`):** `geo:v1:{sha256(norm_q)}:{limit}`
   - **L2 Route (`6h`):** `rt:v1:{o_lat:.4f},{o_lng:.4f}:{d_lat:.4f},{d_lng:.4f}:{dep_hour_utc}:{gvw_10k_bucket}` — decoupled from `interval_miles` and exact pound changes (`10,000 lb` GVW buckets).
   - **L3 Weather Grid (`30m` + `3h` stale-if-error):** `wx:v1:{grid_deg}:{lat_q:.3f},{lng_q:.3f}:{utc_30m_bucket}` — only cache-miss nodes are requested in `<= 3` concurrent `POST` batches (`~450–650 ms`). Adjusting `load_weight_lbs` or switching `10 / 25 / 50 mi` executes in **`< 85 ms`** with zero upstream API calls.
3. **Singleflight & Circuit Breakers:** Per-key `asyncio.Lock` prevents duplicate concurrent upstream fetches; Redis-backed sliding failure circuit breakers (`5` failures/`30s` -> `OPEN 60s`) fail over immediately to secondary providers.

### 2.4 Backend Latency Budget (2,500-mi Coast-to-Coast, 10-mi Sampling)

| Stage | Cold Cache | Warm / Weight Tweak | Mechanism |
| :--- | :--- | :--- | :--- |
| Request validation + IP rate limit | `~2 ms` | `~2 ms` | Pydantic v2 + Redis sliding window |
| Routing API (3 options + instructions) | `~700–1,100 ms` | `~3 ms` | `httpx` HTTP/2 keep-alive + parallel detours if `<3` |
| Polyline decode + checkpoints + step ETAs | `~18 ms` | `~15 ms` | Pure Python Haversine/SLERP + `bisect` |
| Adaptive weather snap + Redis `MGET` | `~5 ms` | `~5 ms` | Vectorized grid keys |
| Open-Meteo batch `POST` (`<= 3` chunks) | `~450–650 ms` | `0 ms` | `asyncio.gather` concurrent requests |
| IDW interp + Risk/Load Engine + Timezones | `~45 ms` | `~35 ms` | NumPy + `timezonefinder` `mmap` (`< 15 MB` RSS) |
| Mercator corridor heatmap pack + GZip | `~25 ms` | `~25 ms` | NumPy `uint8` quantization (`<= 75 KB` gzipped) |
| **Total Backend Response Time** | **`~1.25 – 1.85 s`** | **`~85 ms`** | **Inside `< 2.5 s` SLA & 512 MB PaaS RAM** |

---

## 3. Canonical Monorepo Structure & Quality Gates

### 3.1 Locked Monorepo Layout

```text
weather-aware-truck-routing/
├── .github/workflows/ci.yml            # ruff + mypy + import-linter + pytest + tsc + eslint + playwright + gitleaks
├── .pre-commit-config.yaml
├── .env.example                        # Template only (ZERO real secrets)
├── docker-compose.yml                  # Redis 7 + Django Uvicorn + Vite dev server
├── render.yaml                         # Render backend blueprint
├── README.md                           # Evaluator-first guide
├── docs/
│   ├── architecture.md
│   └── golden-scenarios.md
├── backend/
│   ├── Dockerfile                      # Multi-stage python:3.12-slim + uv (<180 MB image)
│   ├── pyproject.toml                  # Django 5.2, django-ninja 1.8.0, httpx, numpy, timezonefinder, ruff, mypy, import-linter
│   ├── uv.lock
│   ├── manage.py
│   ├── config/
│   │   ├── settings/{base,dev,prod}.py
│   │   ├── asgi.py
│   │   └── urls.py
│   ├── domain/                         # 100% pure Python + NumPy + timezonefinder (ZERO Django/HTTP imports)
│   │   ├── __init__.py
│   │   ├── models.py                   # Canonical dataclasses & RiskLevel IntEnum
│   │   ├── geo.py                      # Polyline6 decode, Haversine, SLERP, 4-tier ETA profile
│   │   ├── detour.py                   # Symmetric overlap O(A,B) dedup & 2-wave perpendicular detours
│   │   ├── timezones.py                # timezonefinder mmap wrapper + DST fold/spring-forward handler
│   │   ├── weather_interp.py           # Unit conversion, hybrid sample_weather_at(), adaptive grid & IDW
│   │   ├── risk_engine.py              # Threshold intervals, Load Rules, Voronoi mileage, 4-tier comparator, advisory
│   │   └── heatmap_encoder.py          # Mercator corridor mask, cosine feathering, piecewise uint8 packer
│   ├── providers/                      # External API adapters + circuit breakers + singleflight
│   │   ├── base.py
│   │   ├── http_client.py
│   │   ├── resilience.py
│   │   ├── geocoding/{geoapify.py,tomtom_search.py}
│   │   ├── routing/{tomtom.py,here.py,osrm.py}
│   │   └── weather/{open_meteo.py,nws.py}
│   ├── api/                            # Django Ninja HTTP layer
│   │   ├── main.py                     # NinjaAPI, global exception handlers, OpenAPI export
│   │   ├── schemas.py                  # Pydantic v2 Single Source of Truth
│   │   ├── rate_limit.py               # Sliding-window Redis/LocMem limiter
│   │   ├── services/trip_orchestrator.py
│   │   └── routes/{health.py,geocode.py,trips.py}
│   └── tests/
│       ├── conftest.py
│       ├── fixtures/                   # Recorded sanitized JSON responses (TomTom, Geoapify, Open-Meteo, NWS)
│       ├── unit/                       # Pure domain tests GT-01..GT-12 (<0.5s)
│       ├── integration/                # respx HTTP transport mocks & cache failover tests
│       └── api/                        # Ninja AsyncClient contract, error & gzip-budget tests
└── frontend/
    ├── package.json                    # react 19, maplibre-gl 6.22.0, @vis.gl/react-maplibre 8.1.3, zustand 5, tailwindcss 4
    ├── package-lock.json
    ├── vite.config.ts
    ├── tsconfig.json                   # strict: true, noUncheckedIndexedAccess: true
    ├── eslint.config.js                # ESLint 9 flat + react-hooks + jsx-a11y
    ├── public/_redirects               # Cloudflare Pages SPA rule: /* /index.html 200
    ├── src/
    │   ├── api/{client.ts,geocode.ts,trips.ts,types.ts,schema.d.ts}
    │   ├── store/useTripStore.ts
    │   ├── map/heatmapEngine.ts        # Imperative Base64->TypedArray decoder, ColorLUTs, rAF ImageData loop
    │   ├── components/
    │   │   ├── input/{TripInputForm,PlaceAutocomplete,LoadWeightControl,DepartureTimePicker,IntervalControl}.tsx
    │   │   ├── map/{RouteMap,MapStyleLayers,HeatmapScrubberBar,LayerSwitcher,MapLegend,CheckpointInspector}.tsx
    │   │   ├── routes/{RouteCardList,RouteCard,RiskBreakdownBar,RouteComparisonModal,GoldenPresetsBar,LoadingSkeletons}.tsx
    │   │   └── layout/{CommandCenterLayout,ErrorBanner}.tsx
    │   └── utils/{formatters.ts,validation.ts}
    └── tests/
        ├── vitest.setup.ts
        ├── unit/
        └── e2e/                        # Playwright SwiftShader WebGL2 golden & 60fps tests
```

### 3.2 Automated Code Quality, Security & Contract Locks
- **Domain Purity (`import-linter`):** CI fails if `backend/domain/` imports `django`, `ninja`, `httpx`, `redis`, `providers`, or `api`.
- **Type & Style Strictness:** `ruff` (`E, F, I, B, UP, S, ASYNC, N, RUF` catching blocking calls inside `async def` and hardcoded credentials), `mypy --strict` + `django-stubs` + `pydantic.mypy`, `tsc --noEmit` (`noUncheckedIndexedAccess`), `eslint --max-warnings=0` (`jsx-a11y`), `prettier --check`.
- **Schema Drift Gate (`openapi-typescript`):** CI runs `python manage.py export_openapi` and regenerates `frontend/src/api/schema.d.ts`, failing on uncommitted diff so backend Pydantic v2 models and frontend TypeScript remain 100% synchronized.
- **Security Hardening:** API keys reside strictly in backend env vars (zero `VITE_*` secrets); `CORS_ALLOWED_ORIGINS` whitelisted to deployed SPA domain; `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")`; sliding-window rate limits (`/geocode/suggest/` `60/min`, `/trips/analyze/` `20/min`, `200/hr`); `gitleaks`, `pip-audit`, and `npm audit --audit-level=high` in CI.

---

## 4. REST & OpenAPI Contract (Single Source of Truth)

Base path: `/api/v1` · `Content-Type: application/json` · `GZipMiddleware` enabled (`Content-Encoding: gzip`).

### 4.1 Endpoints

1. **`GET /api/v1/health/`** — Zero-upstream liveness check (`status`, `redis`, `providers` circuit states, `version`).
2. **`GET /api/v1/geocode/suggest/?q={str}&limit=5`** (`q` min 2, max 120; `limit` 1..8):
   ```json
   {
     "query": "Cheyenne, WY",
     "provider": "geoapify",
     "suggestions": [
       {
         "label": "Cheyenne, WY 82001, USA",
         "city": "Cheyenne",
         "state": "Wyoming",
         "state_code": "WY",
         "lat": 41.139981,
         "lng": -104.820246,
         "timezone_iana": "America/Denver"
       }
     ]
   }
   ```
3. **`POST /api/v1/trips/analyze/`**:
   - **Request Body:**
     ```json
     {
       "origin": { "label": "Cheyenne, WY", "lat": 41.139981, "lng": -104.820246 },
       "destination": { "label": "Salt Lake City, UT", "lat": 40.760779, "lng": -111.891047 },
       "departure_utc": "2026-12-15T15:00:00Z",
       "load_weight_lbs": 38000,
       "interval_miles": 25,
       "heatmap_width": 192,
       "heatmap_height": 128
     }
     ```
   - **Validation Locks:**
     - `haversine(origin, destination) >= 1.0 mi` (`ORIGIN_EQUALS_DESTINATION` `422` if `< 0.05 mi` routed).
     - `departure_utc` in `[now - 6h, now + 14d]` (`PAST_GRACE_MINUTES = 360`; UI gives soft warning past 15m ago).
     - `load_weight_lbs in [0.0, 120_000.0]`; `interval_miles in {10, 25, 50}`; `heatmap_width in [64, 256]`, `heatmap_height in [64, 192]`.
   - **Canonical Response Body (`200 OK`):**
     ```json
     {
       "request_id": "req_9f3c2a1b",
       "meta": {
         "routing_provider": "tomtom",
         "weather_source": "open_meteo",
         "weather_grid_deg": 0.1,
         "weather_nodes_fetched": 64,
         "cache_hits": { "route": false, "weather_nodes": 12 },
         "compute_ms": 1142,
         "forecast_truncated": false
       },
       "origin": { "label": "Cheyenne, WY", "lat": 41.139981, "lng": -104.820246 },
       "destination": { "label": "Salt Lake City, UT", "lat": 40.760779, "lng": -111.891047 },
       "departure_utc": "2026-12-15T15:00:00Z",
       "departure_local": "2026-12-15T08:00:00-07:00",
       "departure_timezone": "America/Denver",
       "interval_miles": 25,
       "load_weight_lbs": 38000,
       "recommended_route_id": "route_2",
       "all_routes_impassable": false,
       "winning_criterion": "safety_no_travel",
       "recommendation_rationale": "Safest passable option: 0.0 No Travel mi (Route 1 has 50.0 No Travel mi under 38,000 lb load).",
       "departure_advisory": null,
       "warnings": [],
       "routes": [
         {
           "route_id": "route_2",
           "label": "I-25 S / I-70 W via Grand Junction",
           "source": "api_alternative",
           "is_recommended": true,
           "recommendation_rank": 1,
           "recommendation_reason": "Safest passable option: 0.0 No Travel mi vs 50.0 mi on I-80 W.",
           "eta_tier_used": "instruction_anchors",
           "total_distance_miles": 546.2,
           "duration_seconds": 28620,
           "eta_arrival_utc": "2026-12-15T22:57:00Z",
           "eta_arrival_local": "2026-12-15T15:57:00-07:00",
           "avg_risk_score": 1.38,
           "max_risk_level": "MODERATE",
           "has_no_travel": false,
           "load_escalated_count": 0,
           "load_escalated_miles": 0.0,
           "has_uncertain_forecast": false,
           "risk_breakdown": {
             "low_miles": 418.7,
             "moderate_miles": 127.5,
             "high_miles": 0.0,
             "severe_miles": 0.0,
             "no_travel_miles": 0.0
           },
           "geometry_geojson": {
             "type": "LineString",
             "coordinates": [[-104.820246, 41.139981], [-104.9903, 39.7392]]
           },
           "checkpoints": [
             {
               "checkpoint_index": 0,
               "mile_marker": 0.0,
               "segment_miles_weight": 12.5,
               "lat": 41.139981,
               "lng": -104.820246,
               "eta_utc": "2026-12-15T15:00:00Z",
               "eta_local": "2026-12-15T08:00:00-07:00",
               "eta_offset_hours": 0.0,
               "timezone_iana": "America/Denver",
               "timezone_abbr": "MST",
               "wind_mph": 28.4,
               "wind_gust_mph": 39.1,
               "rain_in_hr": 0.0,
               "snow_in_hr": 0.0,
               "weather_status": "ok",
               "gust_advisory": true,
               "base_risk": "MODERATE",
               "final_risk": "MODERATE",
               "load_escalated": false,
               "dominant_hazard": "WIND",
               "triggered_rules": [
                 {
                   "code": "WIND_MODERATE",
                   "category": "wind",
                   "from_risk": null,
                   "to_risk": "MODERATE",
                   "reason": "Sustained wind 28.4 mph -> Moderate"
                 }
               ]
             }
           ]
         }
       ],
       "heatmap": {
         "base_utc": "2026-12-15T15:00:00Z",
         "hour_count": 49,
         "grid": {
           "width": 192,
           "height": 42,
           "bbox": [-112.45, 38.55, -104.26, 41.78],
           "merc_y_north": 0.371244,
           "merc_y_south": 0.383411,
           "cell_size_miles": 2.9,
           "buffer_miles": 30.0,
           "active_cell_count": 1120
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
           "snow_stops_in_hr": [0.0, 0.5, 1.0, 2.0, 3.0, 5.0]
         },
         "cell_indices_b64": "<base64 LE uint16[1120]>",
         "feather_alpha_b64": "<base64 uint8[1120]>",
         "frames_risk_b64": "<base64 uint8[49*1120]>",
         "frames_wind_b64": "<base64 uint8[49*1120]>",
         "frames_rain_b64": "<base64 uint8[49*1120]>",
         "frames_snow_b64": "<base64 uint8[49*1120]>"
       }
     }
     ```
   - **Standardized Error Envelope:** `{"error": {"code": "...", "message": "...", "details": {}, "retry_after_seconds": null, "request_id": "..."}}` (`422 VALIDATION_ERROR`, `422 FORECAST_HORIZON_EXCEEDED`, `422 ORIGIN_EQUALS_DESTINATION`, `422 UNROUTABLE_ORIGIN_OR_DEST`, `429 RATE_LIMIT_EXCEEDED`, `502 UPSTREAM_ROUTING_ERROR`, `502 UPSTREAM_WEATHER_ERROR`, `504 UPSTREAM_TIMEOUT`).

---

## 5. Routing, Risk & Recommendation Engine (40% Pillar)

All rules below run inside `backend/domain/` using immutable dataclasses and standard-library `math` / `zoneinfo` / `numpy` / `timezonefinder(in_memory=False)`.

### 5.1 3-Route Generation, Deduplication & Controlled Detours
1. **Multi-Leg Flattening & Conversion:** Concatenate `legs[0..L-1]` dropping duplicate junction vertices (`legs[j].coords[1:]` for `j >= 1`), adjusting TomTom `guidance.instructions[].pointIndex` by `-j` across leg boundaries. Convert distance via exact `1 mi = 1609.344 m`.
2. **Corridor Overlap Deduplication $O(A, B)$:**
   - Resample route $A$ to 50 evenly spaced points; take interior indices `3..46` ($I(A)$, excluding shared endpoints) and compare against 100-point resampling $S(B)$ under adaptive corridor width:
     $$\delta_{\text{dup}} = \operatorname{clamp}(0.015 \cdot D_{\text{primary}},\; 0.25\text{ mi},\; 10.0\text{ mi})$$
   - Reject API alternatives with symmetric overlap $O(A, B) > 0.90$; reject detour candidates with $O(A, B) > 0.85$.
3. **2-Wave Perpendicular Waypoint Detour (when `< 3` unique routes):**
   - Compute tangent bearing $\theta_m$ at $0.45L_0 \to 0.55L_0$ around midpoint $M(0.50L_0)$, then project perpendicular waypoints at $\theta_m \pm \frac{\pi}{2}$ via spherical destination formula:
     - **Wave 1 (4 parallel `O -> via -> D` calls):** $\alpha \in \{0.12, 0.25\}$ giving $d_{\perp} = \operatorname{clamp}(\alpha \cdot D_{\text{gc}},\; 1.5\text{ mi},\; 180\text{ mi})$ Left and Right.
     - **Wave 2 (if still `< 3`):** anchors $0.35L_0$ and $0.65L_0$ at $\alpha = 0.18$ (handles coastal/lake boundaries).
   - **Safety/Sanity Guards:** Reject `L_cand > 1.65 * L_0` or `T_cand > 1.75 * T_0`, reject out-and-back spurs (`final 5% of leg 1` overlapping reversed `first 5% of leg 2` within `0.15 mi`), and prefer selecting 1 Left + 1 Right bypass. If road topology physically admits `< 3` routes (e.g., Florida Keys US-1), emit honest warning rather than fabricating loops.

### 5.2 Geodesic Checkpoint Sampling & 4-Tier Segment-Level ETA
1. **Checkpoint Mile Markers:** Emit $m_k = k \cdot \Delta$ for $\Delta \in \{10, 25, 50\}$ while $m_k < D - 10^{-4}$, plus exact destination $m_{\text{dest}} = D$. Every route yields $\ge 2$ checkpoints (`[0.0, D]` when $D < \Delta$; exact multiples never duplicate $D$).
2. **Spherical Geometry:** Haversine ($R_{\text{mi}} = 3958.761316\text{ mi}$) + SLERP vertex interpolation (`< 1e-9 rad` linear guard).
3. **4-Tier Variable-Speed ETA Profile $(s_0..s_N, \tau_0..\tau_N)$:**
   - **Tier 1a (`annotations`):** Exact per-edge distances & durations (OSRM/HERE).
   - **Tier 1b (`instruction_anchors`):** TomTom `guidance.instructions[]` (`pointIndex`, `routeOffsetInMeters`, `travelTimeInSeconds`), distributing interval time across spanned polyline edge arc-lengths so urban congestion vs. interstate speeds reflect accurately along each mile.
   - **Tier 2 (`steps`):** Maneuver-level durations distributed across step edges.
   - **Tier 3 (`uniform_fallback`):** Proportional `total_duration_seconds * (ds / D)`.
4. **Timezones & DST:** `TimezoneFinder(in_memory=False)` `mmap` lookup with coastal radius / `Etc/GMT` fallback. Parse naive departure in origin TZ (advancing nonexistent Spring-Forward gap +1h with warning; resolving Fall-Back `fold=0` with note). Display every checkpoint ETA in its local IANA timezone (`eta_local`, `timezone_iana`, `timezone_abbr`).

### 5.3 Weather Normalization & Temporal Parity
1. **Open-Meteo Unit Guards (`hourly_units`-verified):**
   - `wind_mph = wind_speed_10m * 2.236936` (from `m/s`; sustained 10m wind drives rules; `wind_gusts_10m` emitted as `gust_advisory` when `>= 35 mph` and higher tier than `final_risk`).
   - `rain_in_hr = (max(0, rain) + max(0, showers)) / 25.4` (captures convective thunderstorms without `precipitation`'s snow SWE double-count).
   - `snow_in_hr = max(0, snowfall) / 2.54` (Open-Meteo `snowfall` is always `cm`, even if `precipitation_unit=inch` is requested!).
   - Normalize via `round(max(0.0, val), 6)` before threshold comparison to eliminate IEEE-754 ULP drift (e.g., `20.1168 m/s -> 45.0`, not `45.00000000000001`).
2. **Hybrid Physical Temporal Interpolation (`sample_weather_at`):**
   For `eta` in $[t_0, t_1)$ with $\alpha = (\text{eta} - t_0)/3600$:
   - **Wind (instantaneous at `t`):** $(1 - \alpha)\, v(t_0) + \alpha\, v(t_1)$.
   - **Rain & Snow (preceding-hour sum $[t_0, t_1)$ reported at $t_1$):** active bucket $r(t_1)$.
   - **Strict Parity:** Checkpoints AND every heatmap frame `h = 0..48` (`base_utc + h hours`) invoke the exact same `sample_weather_at()` + spatial `IDW(p=2, k=4)` interpolator.
   - **Trips `> 48h`:** `forecast_days = clamp(ceil((max_eta_utc - today_00_utc) / 86400) + 1, 3, 16)` evaluates checkpoints out to 16 days (`beyond_horizon` status + warning if any ETA exceeds `timestamps_utc[-1]`).

### 5.4 Risk Thresholds, Load Rules & 4-Tier Ranking

#### Continuous Gap-Free Classification Truth Table
| Hazard | Low (`1`) | Moderate (`2`) | High (`3`) | Severe (`4`) | No Travel (`5`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sustained Wind (`mph`)** | `< 25` `[0, 25)` | `25–34` `[25, 35)` | `35–44` `[35, 45)` | `45–54` `[45, 55)` | `>= 55` `[55, ∞)` |
| **Liquid Rain (`in/hr`)** | `< 0.10` `[0, 0.10)` | `0.10–0.25` `[0.10, 0.25)` | `0.25–0.50` `[0.25, 0.50)` | `0.50–1.00` `[0.50, 1.00]` | `> 1.00` `(1.00, ∞)` |
| **Snowfall (`in/hr`)** | `< 0.5` `[0, 0.5)` | `0.5–1.0` `[0.5, 1.0)` | `1.0–2.0` `[1.0, 2.0)` | `2.0–3.0` `[2.0, 3.0]` | `> 3.0` `(3.0, ∞)` |

#### Load-Weight Escalation Rules (Monotonic `final_risk = max(base_risk, load_wind_risk)`)
- **Rule 1 (`>= 55 mph`):** `No Travel` for **any** load (`WIND_55_PLUS_NO_TRAVEL`).
- **Rule 2 (`45 <= wind < 55 mph` + `load_weight_lbs > 30,000`):** Escalates `Severe -> No Travel` (`LOAD_WIND_45_54_OVER_30K`).
- **Rule 3 (`35 <= wind < 45 mph` + `load_weight_lbs > 40,000`):** Escalates `High -> Severe` (`LOAD_WIND_35_44_OVER_40K`).
- Never downgrades: if Rain or Snow is already `No Travel`, `final_risk` stays `No Travel` (`load_escalated = False`).

#### 1D Voronoi Midpoint Mileage Conservation
For ordered checkpoints $0 = m_0 < m_1 < \dots < m_{M-1} = D$:
$$w_0 = \frac{m_1 - m_0}{2},\qquad w_k = \frac{m_{k+1} - m_{k-1}}{2}\;\;(1 \le k \le M-2),\qquad w_{M-1} = \frac{m_{M-1} - m_{M-2}}{2}$$
Guaranteed conservation: $\sum_{k=0}^{M-1} w_k = D$ for any partial tail (`low_miles + moderate_miles + high_miles + severe_miles + no_travel_miles == total_distance_miles`), yielding distance-weighted average risk:
$$\bar{R} = \frac{1}{D}\sum_{k=0}^{M-1} w_k \cdot \operatorname{int}(r_k) \in [1.000, 5.000]$$

#### Transitive Route Recommendation Comparator & Departure Advisory
```python
route_sort_key = (
    round(s.no_travel_miles, 2),          # Tier 0: Impassable safety gate (0.00 ties identically)
    round(s.severe_miles, 2),             # Tier 1: Fewest Severe miles
    round(s.high_miles, 2),               # Tier 2: Fewest High miles
    round(s.avg_risk_score, 3),           # Tier 3: Lowest distance-weighted avg risk
    round(route.total_duration_seconds),  # Tier 4: Shortest travel time
    round(route.total_distance_miles, 2), # Deterministic tie-break
    route.route_id,
)
```
When all 3 routes have `no_travel_miles > 0`, `all_routes_impassable = True` and an in-memory `+1h..+24h` scan across the already-fetched hourly weather buffer emits `departure_advisory` pointing to the earliest passable window (zero extra API calls).

---

## 6. Frontend, WebGL2 Map & 60fps Corridor Heatmap (40% Pillar)

### 6.1 Stack & Why `ImageSource` Beats Gaussian KDE
- **Packages:** React 19 + TypeScript 5 + Vite 6 + Tailwind CSS v4 + Zustand 5 + **`maplibre-gl` (`6.22.0`)** + **`@vis.gl/react-maplibre` (`8.1.3`)** + **OpenFreeMap** (`/styles/dark` default & `/styles/positron`).
- **Why WebGL2 `ImageSource` + `raster` (`raster-resampling: 'linear'`, `raster-fade-duration: 0`):**
  1. **Scale-Invariant Meteorological Accuracy:** Native `heatmap` / Gaussian KDE sums overlapping points as you zoom out, falsely turning calm 15 mph corridors bright red; `ImageSource` maps intensive weather speeds/rates strictly to exact threshold colors at every zoom `3..12`.
  2. **`< 0.2 ms` per `rAF` Frame (`60 FPS`):** One `ImageData(width, height)` + `Uint32Array` view is allocated once per trip. Scrubbing `0..48h` (or `1x/2x/4x` fractional playback) runs a tight ~1,000-element typed-array LUT blend and calls `source.updateImage({ image: imageData })` with **zero React Virtual DOM re-renders** and **zero network requests**.
  3. **Clean Layer Z-Order:** Inserted via `beforeId` right above land/water fills and strictly **below** OpenFreeMap roads, highway shields, city names, routes, and checkpoints.

### 6.2 Web Mercator Projection Parity, Cosine Feathering & Piecewise `0..255` LUTs
- **Mercator Y Alignment:** Backend samples pixel rows uniformly in Web Mercator Y ($\text{mercY}(\phi) = \ln(\tan(\frac{\pi}{4} + \frac{\phi\pi}{360}))$) across `width <= 192, height <= 128` (`buffer_miles = max(30, ceil(2.5 * cell_size_miles))` -> `300..1,400` active cells) so pixels align with `0`-pixel latitude drift from `24°N` to `49°N`.
- **Cosine Edge Feathering:** Active cells (`d <= buffer_miles`) taper smoothly from `255` (`d <= buffer_miles - 12`) to `0` at `buffer_miles` via cosine curve; WebGL premultiplied alpha prevents dark halo artifacts.
- **5-Band Piecewise Quantization (`piecewise_risk_bands_v1`, stops `[51, 102, 153, 204]`):**
  Backend `_lerp_u8` maps `[0..50]` (Low), `[51..101]` (Moderate), `[102..152]` (High), `[153..203]` (Severe), `[204..255]` (No Travel) across **all 4 metrics** (`frames_risk_b64` with Load Rules applied, `frames_wind_b64`, `frames_rain_b64`, `frames_snow_b64`). `lut[0]` has `alpha=0` for Rain/Snow so dry corridors stay clean.

### 6.3 Colorblind-Safe Palette & Layer Sandwich (Bottom → Top)

| Layer Stack | Visual Role & Colors (Dark / Light Mode) |
| :--- | :--- |
| 1. Basemap Fills | OpenFreeMap landcover & water |
| 2. `corridor-weather-raster` | `ImageSource` heatmap (`opacity 0.65`, adjustable `0.25–0.85`): **Low** Teal (`#2DD4BF` at `4–15%` alpha so clear roads stay crisp), **Moderate** Amber (`#FBBF24`), **High** Orange (`#F97316`), **Severe** Crimson (`#EF4444`), **No Travel** Magenta (`#C026D3`). |
| 3. Basemap Roads & Labels | Interstate shields, borders, cities remain crisp above weather |
| 4–8. Routes (`alt`, `selected`, `hitarea`) | **Hue-Orthogonal Cool Blues/Slates** (`#38BDF8` selected `6px` + `10px` dark/light casing; `#94A3B8` alternatives `4px`; `18px` invisible hitarea) so route lines never blend into storm colors. |
| 9–11. Checkpoints (3 Static WebGL LOD Layers) | **Zero DOM `<Marker>` nodes** (~990 points render in `<0.5 ms`): `checkpoints-critical` (`HIGH/SEVERE/NO_TRAVEL` always visible), `checkpoints-every-5th` (`LOW/MOD` index `% 5 == 0` at `zoom 0–8`), `checkpoints-detail` (all `LOW/MOD` fading in at `zoom 7.5–8.5`). Unselected routes dim to `0.25` opacity. |
| 12–13. Focus Halo & A/B Pins | Selected checkpoint ring + Origin `A` / Destination `B` SVG pins |

### 6.4 UX Workspace & Accessibility
- **Desktop (`>= 1024px`):** Split-pane `100dvh` Command Center (`420px` left rail with collapsible trip form + 3 Route Comparison Cards showing stacked `RiskBreakdownBar`, `NO TRAVEL` banners, `DepartureAdvisory` 1-click apply, and `"Compare All 3"` 4-tier matrix; full-bleed map stage with `LayerSwitcher`, `MapLegend`, floating `0–48h` `HeatmapScrubberBar`, and `CheckpointInspector` with `"Jump Heatmap to Arrival (+Xh)"` button).
- **Mobile (`< 1024px`):** Full-screen map + compact top trip pill + floating scrubber + GPU-animated 3-snap draggable bottom sheet (`120px` peek / `48%` / `88%`).
- **Accessibility & Resilience:** WCAG 2.1 AA contrast (`>= 4.5:1`), `role="slider"` with `ArrowLeft/Right` (`±1h`), `Shift+Arrow` (`±3h`), `Home/End`, `Space` (Play/Pause), WebGL `webglcontextlost` recovery handler, and `15–25s` loading skeletons.

---

## 7. Testing, Golden Verification & Performance Strategy (15% Pillar)

### 7.1 Backend Test Pyramid
- **Pure Domain Unit Tests (`backend/tests/unit/`, `< 0.5s`, `>= 95%` coverage):**
  - `GT-01`: Exact threshold boundaries (`24.9999/25.0`, `0.0999/0.10/0.25/0.50/1.00/1.0001`, `0.4999/0.50/1.00/2.00/3.00/3.0001`).
  - `GT-02`: Load Weight strict inequalities (`30,000` vs `30,001 lb`, `40,000` vs `40,001 lb`, `>=55 mph` at `0 lb`, monotonic non-downgrade when Rain is `No Travel`).
  - `GT-03`: Open-Meteo `rain + showers`, `snowfall cm/2.54`, `20.1168 m/s -> 45.0` IEEE-754 guard, non-escalating `gust_advisory`.
  - `GT-04`: SLERP + Tier-1a/1b `InstructionAnchor` urban/highway variable-speed ETA (`3900 s` vs naive `2700 s`) + `0..255` quantization stops (`51/102/153/204`).
  - `GT-05`: Hybrid temporal interpolation (linear wind vs active-bucket preceding-hour precip).
  - `GT-06 / GT-07`: Short trips `< interval`, exact-multiple deduplication, Voronoi mileage conservation ($\sum w_k = D$) with partial tails.
  - `GT-08..GT-11`: Full 4-tier ranking cascade + Tier 0 `No Travel` safety gate + `+1h..+24h` `DepartureAdvisory`.
  - `GT-12`: DST spring-forward gap adjustment, cross-timezone ETA display, and out-and-back spur rejection (`O > 0.85`).
- **Integration & Contract Tests (`backend/tests/integration/` & `api/`):** `respx` recorded HTTP fixtures testing TomTom `< 3` detour cascades, `COMPUTE_TIME_LIMIT_EXCEEDED -> car/HERE`, `departAt >= now+60s` & `GVW` clamps, Open-Meteo `429 -> NWS`, Redis `-> LocMemCache` failover, singleflight lock coalescing, `429` rate limit, and `<= 100 KB` gzipped heatmap payload.

### 7.2 Frontend & Playwright WebGL2 Performance Profiling
- **Vitest (`frontend/tests/unit/`):** Typed-array Base64 decode, `ABGR` endianness guard, `51/102/153/204` LUT stops, dry-sky `alpha=0`, keyboard ARIA slider, form validation.
- **Playwright WebGL2 CI (`--use-gl=angle --use-angle=swiftshader`):**
  - `perf.spec.ts`: Programmatic `4x` playback + scrub asserts `renderHeatmapFrame` P95 `<= 4.0 ms`, `<RouteCardList>` re-renders `=== 0`, and `<= 2` `.maplibregl-marker` DOM nodes on a 3,300-mi `10 mi` trip (~990 checkpoints).
  - `vite build` CI assertion enforces initial JS bundle `<= 350 KB` gzipped.

### 7.3 Five Golden Demo Scenarios (Pre-Loaded 1-Click Presets + Regression Suite)

| ID | Corridor | Settings | What It Demonstrates & Verifies |
| :--- | :--- | :--- | :--- |
| **GS-1** | **Cheyenne, WY → Salt Lake City, UT** (`I-80` vs `I-25/I-70`) | `25 mi`, sweep `25k → 38k → 45k lb` | `47 mph` crosswind escalates `Severe -> No Travel` at `38k lb`; Tier 0 picks safer alt route + triggers `DepartureAdvisory`. |
| **GS-2** | **Denver, CO → Grand Junction, CO** (`I-70` vs `US-50`) | `10 mi`, `35,000 lb` | `2.4 in/hr` (`6.1 cm/hr`) Vail Pass snow + `"Jump Heatmap to Arrival (+3h)"` + Snow layer isolation. |
| **GS-3** | **New York, NY → Charlotte, NC** (`I-95` vs `I-81`) | `25 mi`, `32,000 lb` | Convective `rain + showers` (`0.70 in/hr` Severe) causes Tier 1 to prefer 35-min longer inland `I-81`. |
| **GS-4** | **Seattle, WA → Miami, FL** (~3,300 mi) | `10 mi`, `42,000 lb` | 4-timezone ETA (`PST→EST`), `>48h` `forecast_days=5`, adaptive `<=280` weather grid, ~990 WebGL checkpoints, `< 2.5s` SLA, `<= 75 KB` heatmap. |
| **GS-5** | **Austin, TX → San Antonio, TX** (~80 mi) | `25 mi`, `20,000 lb` | `<3` native alternatives trigger perpendicular waypoint detours (`I-35`, `US-281`, `TX-130`) + partial-tail Voronoi conservation. |

---

## 8. Hosted Production Deployment & Reliability Plan

### 8.1 Zero-Cost / Low-Cost Production Topology

| Component | Recommended Host | Tier & Limits | Reliability & Cold-Start Safeguards |
| :--- | :--- | :--- | :--- |
| **Frontend SPA** | **Cloudflare Pages** | **$0/mo**, unlimited static bandwidth, commercial-friendly, no CC | Global edge CDN + `public/_redirects` SPA fallback + silent `GET /api/v1/health/` warm-up ping on page mount. |
| **Backend ASGI** | **Render Free Web Service** *(Dockerized Uvicorn `--workers 1`)* | **$0/mo**, 512 MB RAM, 750 free hrs/mo, no CC | Lean `< 180 MB` image (`~150–185 MB` RSS); free **UptimeRobot / Cron-job.org** `10-min` ping on `/api/v1/health/` prevents 15-min idle spin-down; upgrade option to **Railway Hobby (`$5/mo`)** or **Render Starter (`$7/mo`)** for zero sleep during evaluation week. |
| **Cache & Limiter** | **Upstash Redis Free** | **$0/mo**, 250 MB RAM, 500k cmds/mo, TLS `rediss://`, never expires | `0.5s` timeout + automatic `LocMemCache` failover prevents 502s. Zero persistent DB required (eliminates Render 30-day Postgres expiry). |

### 8.2 Production Environment Variables
- **Frontend (`Cloudflare Pages`):** `VITE_API_BASE_URL`, `VITE_ENABLE_DEMO_PRESETS=true`, optional `VITE_MAP_STYLE_DARK` / `VITE_MAP_STYLE_LIGHT`.
- **Backend (`Render / Railway`):** `DJANGO_SETTINGS_MODULE=config.settings.prod`, `DJANGO_SECRET_KEY`, `ALLOWED_HOSTS`, `CORS_ALLOWED_ORIGINS`, `REDIS_URL`, `GEOAPIFY_API_KEY`, `TOMTOM_API_KEY`, optional `HERE_API_KEY`, `OPEN_METEO_BASE_URL`, `OPEN_METEO_API_KEY`, `NWS_USER_AGENT`.

---

## 9. Phased Build Roadmap

| Phase | Deliverables | Exit Criteria |
| :--- | :--- | :--- |
| **1. Repo, CI & Contracts** | Monorepo scaffold, `uv` + `Vite`, `ruff`/`mypy`/`eslint`/`import-linter`, `docker-compose.yml`, `.github/workflows/ci.yml`. | Green CI on `/api/v1/health/` + strict lint/type gates. |
| **2. Pure Domain Engine** | `backend/domain/` (`geo`, `detour`, `timezones`, `weather_interp`, `risk_engine`, `heatmap_encoder`) + `GT-01..GT-12` tests. | 100% unit tests passing in `< 0.5s`, `>= 95%` domain coverage, `import-linter` clean. |
| **3. Adapters, Cache & API** | Geoapify/TomTom/HERE/Open-Meteo/NWS adapters, `ResilientCache`, singleflight, rate limiter, Ninja endpoints, `openapi-typescript` `schema.d.ts`, `respx` integration tests. | All integration/API tests green; `< 2.5s` cold smoke test on GS-1 & GS-4; heatmap `<= 100 KB` gzipped. |
| **4. Map, Heatmap & UX** | `useTripStore`, input controls, `RouteMap` (OpenFreeMap + MapLibre v6), `heatmapEngine.ts`, LOD checkpoints, `CheckpointInspector`, `RouteCardList`, `HeatmapScrubberBar`, `GoldenPresetsBar`. | Vitest green; `vite build <= 350 KB` gzipped; Dark/Light & 375px mobile verified. |
| **5. E2E Perf & Golden QA** | Playwright `--use-angle=swiftshader` E2E + `perf.spec.ts` across GS-1..GS-5. | `renderHeatmapFrame` P95 `<= 4.0 ms`, `0` card re-renders during scrub, `<= 2` DOM markers. |
| **6. Hosting, Docs & Loom** | Deploy Cloudflare Pages + Render + Upstash + keep-alive ping, warm GS-1..GS-5 cache, write `README.md`, record Loom walkthrough. | Fresh incognito E2E pass on live URL; Loom audited against live app. |

---

## 10. Documentation & Loom Walkthrough Blueprint (5% Pillar)

### 10.1 Evaluator-First `README.md` Structure
1. **Top Links:** Live Hosted App URL · Loom Walkthrough Video · CI Badge · 1-sentence summary.
2. **Architecture & Trade-Offs:** Embedded Mermaid diagram + why `OpenFreeMap + ImageSource` (60fps, zero KDE distortion) + adaptive weather snapping (`<= 280` coords) + TomTom `InstructionAnchor` ETAs.
3. **Risk, Load & Ranking Matrix:** Exact Wind/Rain/Snow tables, Load Rules (`>30k`, `>40k`, `>=55 mph`), Voronoi conservation equation, and Tier 0 + Tiers 1–4 ranking logic.
4. **Setup & Verification:** `docker compose up` & local `uv`/`npm` commands, free API key guide, and exact `pytest` / `ruff` / `mypy` / `import-linter` / `vitest` / `playwright` commands.
5. **Attributions:** Open-Meteo (`CC BY 4.0`), Geoapify, TomTom, OpenFreeMap / OpenStreetMap contributors.

### 10.2 `7:30` Loom Walkthrough Script
> **2026 Loom Quota Note:** Loom's free Starter plan enforces a `5:00` limit. Use Loom's **14-day Business Trial** for the full `7:30` cut (`1080p`), or compress Chapters 1–6 cleanly into **`4:50`** if using Starter.

1. **`0:00–0:45` — Problem & Live Hosted Overview:** Open Cloudflare Pages URL; show dark OpenFreeMap canvas, input controls (`10/25/50` mi, load presets), and live responsiveness.
2. **`0:45–2:30` — Load Escalation & Tier 0 Safety Gate (`GS-1`, Cheyenne → SLC):** Run at `25k lb`, bump to `38k lb` (`< 100ms` cached recompute), inspect `LOAD_WIND_45_54_OVER_30K` escalation (`Severe -> No Travel`), show safer alternative recommended + `DepartureAdvisory`.
3. **`2:30–4:00` — 0–48h 60fps Heatmap & `I-70` Snow (`GS-2`, Denver → Grand Junction):** Scrub `0–48h` slider + toggle `4x` playback, switch `Risk / Snow / Wind` layers, click Vail Pass checkpoint -> `"Jump Heatmap to Arrival (+3h)"`, highlight zero network calls in DevTools Network tab.
4. **`4:00–5:00` — Multi-Hazard Trade-Off & 10-Mile Scale (`GS-3` & `GS-4`):** Show NYC → Charlotte Tier 1 recommendation (`Fewest Severe Miles` beating 35-min faster coastal I-95) and Seattle → Miami pan/zoom over ~990 WebGL checkpoints at 60fps.
5. **`5:00–6:30` — Code Quality & Pure Domain Engine:** Walk through `backend/domain/risk_engine.py`, `backend/domain/weather_interp.py`, `frontend/src/map/heatmapEngine.ts`, and run `pytest` + `import-linter` + `ruff` + `mypy`.
6. **`6:30–7:30` — Resiliency & Hosting Wrap-Up:** Show `README.md`, `.github/workflows/ci.yml`, `/api/docs`, and explain Open-Meteo rate-limit protection + TomTom/NWS/LocMem fallbacks.
