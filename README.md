# Spotter Weather-Aware Truck Routing

A **React + Django** web application that helps commercial truck drivers choose the safest, fastest viable route across **3 route options** by sampling hourly forecasts along **10 / 25 / 50-mile** checkpoints at each checkpoint's exact ETA, applying wind/rain/snow and cargo load-weight escalation rules, and rendering a **60fps `0–48h` corridor weather heatmap**.

---

## 1. System Architecture & Stack

```mermaid
flowchart LR
    UI["React 19 + TypeScript + Vite\n(MapLibre GL JS v6 + WebGL2 ImageSource)"] -->|"GET /api/v1/geocode/suggest/\nPOST /api/v1/trips/analyze/"| API["Django 5.2+ + Django Ninja 1.8.0\n(Uvicorn ASGI + GZip)"]

    API --> ORCH["TripOrchestrator\n(Async Singleflight + Circuit Breakers)"]
    ORCH --> DOM["Pure Python Domain Engine\n(backend/domain/ — zero Django/HTTP imports)"]
    ORCH <-->|"TTL Cache (24h/6h/30m)"| CACHE[("Redis 7\n(+ LocMemCache failover)")]

    ORCH --> GEO["Geoapify / TomTom / Open-Meteo Geo"]
    ORCH --> RT["TomTom Truck v1 / HERE v8 / OSRM + Detours"]
    ORCH --> WX["Open-Meteo Bulk POST / NOAA NWS Fallback"]
    UI --> OFM["OpenFreeMap Vector Tiles (Dark & Positron)"]
```

### Why These Architectural Choices?
- **Zero-Key Map & 60fps `ImageSource` Heatmap:** Uses `maplibre-gl` (`^6.22.0`) + `@vis.gl/react-maplibre` + OpenFreeMap vector tiles with a Web Mercator sparse `ImageSource` (`<= 192×128`) preloaded once (`49` frames `t = 0..48h`) and updated via a reusable `ImageData` buffer in `< 0.5 ms` per `requestAnimationFrame` tick—zero network calls during scrubbing and no Gaussian KDE zoom-out over-saturation.
- **Open-Meteo Rate-Limit & Unit Protection:** Snaps corridor checkpoints + heatmap cells onto an adaptive spatial grid (`<= 280` unique points on `<= 7`-day trips), asserts `hourly_units`, sums `rain + showers` for liquid rain, converts `snowfall` `cm/hr -> in/hr`, and pairs instantaneous linear wind interpolation with active-hour precipitation buckets.
- **Pure Domain Purity:** `backend/domain/` contains zero Django, HTTP, or provider imports (programmatically enforced via `import-linter`).

---

## 2. Weather Risk, Load Rules & Ranking Specification

### Checkpoint Weather Thresholds (Continuous Gap-Free Intervals)
| Hazard | Low (`1`) | Moderate (`2`) | High (`3`) | Severe (`4`) | No Travel (`5`) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Sustained Wind (`mph`)** | `< 25` | `25–34` (`[25, 35)`) | `35–44` (`[35, 45)`) | `45–54` (`[45, 55)`) | `>= 55` |
| **Liquid Rain (`in/hr`)** | `< 0.10` | `0.10–0.25` (`[0.10, 0.25)`) | `0.25–0.50` (`[0.25, 0.50)`) | `0.50–1.00` (`[0.50, 1.00]`) | `> 1.00` |
| **Snowfall (`in/hr`)** | `< 0.5` | `0.5–1.0` (`[0.5, 1.0)`) | `1.0–2.0` (`[1.0, 2.0)`) | `2.0–3.0` (`[2.0, 3.0]`) | `> 3.0` |

### Load-Weight Escalation Rules (Monotonic)
- `>= 55 mph` → **No Travel** for any load
- `45–54 mph` + `> 30,000 lb` → **No Travel** (`LOAD_WIND_45_54_OVER_30K`)
- `35–44 mph` + `> 40,000 lb` → **Severe** (`LOAD_WIND_35_44_OVER_40K`)

### Route Recommendation Priority
1. **Tier 0 Safety Gate:** Fewest **No Travel** miles (`0.0` passable routes always beat impassable routes; if all routes have No Travel segments, an in-memory `+1h..+24h` departure advisory is generated).
2. **Fewest Severe miles** (1D Voronoi midpoint conservation ensures segment miles sum strictly to route distance).
3. **Fewest High miles**
4. **Lowest average risk** (distance-weighted `1.000–5.000`)
5. **Shortest travel times**

---

## 3. Local Setup & Running

### Option A: Docker Compose (Redis + Django + Vite)
```bash
cp .env.example .env
# Optional: add GEOAPIFY_API_KEY and TOMTOM_API_KEY (app also works keyless via Open-Meteo + OSRM)
docker compose up --build
```
- Frontend: `http://localhost:5173`
- Backend OpenAPI Docs: `http://localhost:8000/api/v1/docs`

### Option B: Manual Local Dev
```bash
# Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -e ".[dev]"
uvicorn config.asgi:application --reload --port 8000

# Frontend (new terminal)
cd frontend
npm install
npm run dev
```

---

## 4. Verification & Quality Commands

```bash
# Backend lint, types, architecture contracts, and unit + integration + API tests
cd backend
.venv/bin/ruff check .
.venv/bin/ruff format --check .
.venv/bin/mypy domain providers api config
.venv/bin/lint-imports
.venv/bin/pytest --cov=domain --cov-report=term-missing -v

# Frontend typecheck, lint, unit tests, production build, and Playwright WebGL2 E2E
cd frontend
npx tsc --noEmit
npm run lint
npm run test:unit
npm run build
npm run test:e2e
```

---

## 5. Attributions & Licensing
- **Weather Forecasts & Fallback Geocoding:** [Open-Meteo](https://open-meteo.com/) (`CC BY 4.0`; commercial endpoint configurable via `OPEN_METEO_BASE_URL` / `OPEN_METEO_API_KEY`) & NOAA/NWS (`api.weather.gov`).
- **Basemap Vector Tiles:** [OpenFreeMap](https://openfreemap.org/) © OpenStreetMap contributors.
- **Commercial Geocoding / Truck Routing:** Geoapify, TomTom Routing API v1, HERE Routing v8 (keys kept strictly server-side).
