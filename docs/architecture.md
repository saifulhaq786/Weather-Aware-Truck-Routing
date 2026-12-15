# Architecture Notes — Spotter Weather-Aware Truck Routing

## Separation of Concerns (Ports & Adapters)
- **`backend/domain/`**: Pure Python + NumPy + `timezonefinder` (`in_memory=False`). Contains zero imports from `django`, `ninja`, `httpx`, `redis`, `providers`, or `api` (enforced by `import-linter`).
- **`backend/providers/`**: Async `httpx` HTTP/2 clients with transient retry, `ResilientCache` (Redis 7 with automatic `LocMemCache` failover), sliding-window circuit breakers, and `SingleflightGroup` request coalescing.
- **`backend/api/`**: Django Ninja 1.8.0 Pydantic v2 DTOs (exported to `frontend/src/api/schema.d.ts` via `openapi-typescript`), IP rate limiter, and `TripOrchestrator`.
- **`frontend/`**: React 19 + TypeScript + Vite + Zustand 5 + MapLibre GL JS v6 (`6.22.0`) + `@vis.gl/react-maplibre` (`8.1.3`) + OpenFreeMap vector tiles.

## 60fps Heatmap & Parity Design
1. Backend snaps corridor coordinates onto an adaptive `0.10°–0.35°` weather grid capped below Open-Meteo's burst limit.
2. Checkpoints AND all `49` hourly Mercator heatmap cells (`t = 0..48h`) evaluate weather via the identical `sample_weather_at()` + `IDW (p=2, k=4)` pipeline and `piecewise_risk_bands_v1` breakpoints (`[51, 102, 153, 204]`).
3. Frontend decodes the gzipped Base64 buffers once per trip and mutates a single `ImageData` buffer via `ImageSource.updateImage()` inside `requestAnimationFrame` without React VDOM re-renders.
