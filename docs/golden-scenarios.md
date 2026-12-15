# Golden Demo & Verification Scenarios

1. **GS-1 — Cheyenne, WY → Salt Lake City, UT (`I-80 W` vs `I-25/I-70`)**:
   - `25 mi`, sweep `25,000 -> 38,000 -> 45,000 lb`.
   - Verifies `45–54 mph` + `>30,000 lb` escalation (`LOAD_WIND_45_54_OVER_30K`), Tier 0 `No Travel` safety gate selecting the safer alternative, and `+Xh` `DepartureAdvisory`.
2. **GS-2 — Denver, CO → Grand Junction, CO (`I-70 W` vs `US-50`)**:
   - `10 mi`, `35,000 lb`.
   - Verifies Open-Meteo `snowfall` `cm/hr -> in/hr` conversion, anchored mountain-pass ETAs, `"Jump +Xh"` checkpoint-to-heatmap alignment, and `Snow` layer isolation.
3. **GS-3 — New York, NY → Charlotte, NC (`I-95 S` vs `I-81`)**:
   - `25 mi`, `32,000 lb`.
   - Verifies convective `rain + showers` aggregation and Tier 1 (`Fewest Severe Miles`) preferring a slightly longer safer corridor.
4. **GS-4 — Seattle, WA → Miami, FL (`~3,300 mi` cross-country)**:
   - `10 mi`, `42,000 lb`.
   - Verifies 4-timezone local ETA formatting, dynamic `forecast_days` (`>48h` drive), adaptive weather grid capping (`<= 280` unique points), ~990 WebGL LOD checkpoints (`<= 2` DOM markers), and `< 100 KB` gzipped payload.
5. **GS-5 — Austin, TX → San Antonio, TX (`~80 mi` short-haul)**:
   - `25 mi`, `20,000 lb`.
   - Verifies 2-wave perpendicular detour generation when `< 3` native alternatives return and exact Voronoi mileage conservation with trailing partial segments.
