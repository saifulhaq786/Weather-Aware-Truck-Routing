import { expect, test } from '@playwright/test';

function makeB64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return btoa(bin);
}

function buildMockTripResponse(checkpointCountPerRoute = 18) {
  const activeCount = 40;
  const idxBuf = new ArrayBuffer(activeCount * 2);
  const idxView = new DataView(idxBuf);
  const feather = new Uint8Array(activeCount).fill(255);
  const risk = new Uint8Array(49 * activeCount);
  const wind = new Uint8Array(49 * activeCount);
  const rain = new Uint8Array(49 * activeCount);
  const snow = new Uint8Array(49 * activeCount);

  for (let i = 0; i < activeCount; i++) {
    idxView.setUint16(i * 2, i * 2, true);
  }
  for (let h = 0; h < 49; h++) {
    for (let i = 0; i < activeCount; i++) {
      risk[h * activeCount + i] = h < 12 ? 210 : 30;
      wind[h * activeCount + i] = h < 12 ? 175 : 25;
      snow[h * activeCount + i] = h === 3 ? 165 : 0;
    }
  }

  const makeDirections = (hasHazardTurn: boolean) => [
    {
      step_index: 0,
      maneuver: 'depart',
      instruction: 'Depart West on I-80 W',
      road_name: 'I-80 W',
      distance_miles: 180.0,
      cumulative_miles: 0,
      duration_seconds: 9600,
      lat: 41.14,
      lng: -104.82,
      bearing_deg: 272.0,
      eta_local: '2026-12-15T08:00:00-07:00',
      timezone_abbr: 'MST',
      eta_offset_hours: 0,
      weather_risk: 'LOW',
      wind_mph: 18.0,
      crosswind_mph: 10.5,
    },
    {
      step_index: 1,
      maneuver: 'merge',
      instruction: 'Merge onto I-70 W toward Grand Junction',
      road_name: 'I-70 W',
      distance_miles: 260.0,
      cumulative_miles: 180.0,
      duration_seconds: 14000,
      lat: 40.9,
      lng: -108.55,
      bearing_deg: 264.0,
      eta_local: '2026-12-15T10:45:00-07:00',
      timezone_abbr: 'MST',
      eta_offset_hours: 2.75,
      weather_risk: hasHazardTurn ? 'NO_TRAVEL' : 'LOW',
      wind_mph: hasHazardTurn ? 47.2 : 18.0,
      crosswind_mph: hasHazardTurn ? 38.5 : 10.5,
    },
    {
      step_index: 2,
      maneuver: 'arrive',
      instruction: 'Arrive at Salt Lake City, UT',
      road_name: '',
      distance_miles: 0,
      cumulative_miles: 440.0,
      duration_seconds: 0,
      lat: 40.76,
      lng: -111.89,
      bearing_deg: 270.0,
      eta_local: '2026-12-15T15:57:00-07:00',
      timezone_abbr: 'MST',
      eta_offset_hours: 7.95,
      weather_risk: 'LOW',
      wind_mph: 14.0,
      crosswind_mph: 6.0,
    },
  ];

  const makeCheckpoints = (_routeId: string, hasNoTravel: boolean) =>
    Array.from({ length: checkpointCountPerRoute }, (_, idx) => ({
      checkpoint_index: idx,
      mile_marker: idx * 10,
      segment_miles_weight: 10,
      lat: 41.14 - (idx / checkpointCountPerRoute) * 0.38,
      lng: -104.82 - (idx / checkpointCountPerRoute) * 7.07,
      eta_utc: '2026-12-15T18:00:00Z',
      eta_local: '2026-12-15T11:00:00-07:00',
      eta_offset_hours: idx * 0.5,
      timezone_iana: 'America/Denver',
      timezone_abbr: 'MST',
      wind_mph: hasNoTravel && idx === 3 ? 47.2 : 18.0,
      wind_gust_mph: 56.0,
      wind_direction_deg: 295,
      wind_compass: 'WNW',
      route_bearing_deg: 272,
      crosswind_mph: hasNoTravel && idx === 3 ? 38.5 : 10.5,
      temperature_f: idx === 5 ? 27.0 : 37.0,
      visibility_miles: 8.5,
      freezing_precip_risk: idx === 5,
      rain_in_hr: 0.0,
      snow_in_hr: idx === 5 ? 2.4 : 0.0,
      weather_status: 'ok',
      gust_advisory: false,
      base_risk: hasNoTravel && idx === 3 ? 'SEVERE' : 'LOW',
      final_risk: hasNoTravel && idx === 3 ? 'NO_TRAVEL' : 'LOW',
      load_escalated: hasNoTravel && idx === 3,
      dominant_hazard: hasNoTravel && idx === 3 ? 'WIND' : 'NONE',
      triggered_rules:
        hasNoTravel && idx === 3
          ? [
              {
                code: 'LOAD_WIND_45_54_OVER_30K',
                category: 'load',
                from_risk: 'SEVERE',
                to_risk: 'NO_TRAVEL',
                reason:
                  'Wind 47.2 mph (45-54) + load 38,000 lb (>30,000 lb) -> Escalated to No Travel',
              },
            ]
          : [],
    }));

  return {
    request_id: 'req_mock_e2e',
    meta: {
      routing_provider: 'tomtom',
      weather_source: 'open_meteo',
      weather_grid_deg: 0.1,
      weather_nodes_fetched: 24,
      cache_hits: { route: false, weather_nodes: 0 },
      compute_ms: 420,
      forecast_truncated: false,
      weather_observed_at_utc: '2026-12-15T15:00:00Z',
      active_alerts_count: 1,
    },
    origin: { label: 'Cheyenne, WY', lat: 41.139981, lng: -104.820246 },
    destination: { label: 'Salt Lake City, UT', lat: 40.760779, lng: -111.891047 },
    departure_utc: '2026-12-15T15:00:00Z',
    departure_local: '2026-12-15T08:00:00-07:00',
    departure_timezone: 'America/Denver',
    interval_miles: 10,
    load_weight_lbs: 38000,
    recommended_route_id: 'route_2',
    all_routes_impassable: false,
    winning_criterion: 'safety_no_travel',
    recommendation_rationale:
      'Safest passable option: 0.0 No Travel mi (I-80 W has 50.0 No Travel mi).',
    departure_advisory: {
      delay_hours: 4,
      suggested_departure_utc: '2026-12-15T19:00:00Z',
      suggested_departure_local: '2026-12-15T12:00:00-07:00',
      suggested_route_id: 'route_1',
      expected_no_travel_miles: 0,
      reason: 'Delaying departure by +4h clears high winds along I-80 W.',
    },
    warnings: [],
    active_alerts: [
      {
        event: 'High Wind Warning',
        severity: 'Severe',
        headline: 'Gusts over 55 mph along mountain corridor',
        area_desc: 'Southern Wyoming',
        expires_utc: '2026-12-16T06:00:00Z',
      },
    ],
    routes: [
      {
        route_id: 'route_2',
        label: 'I-25 S / I-70 W via Grand Junction',
        source: 'api_alternative',
        is_recommended: true,
        recommendation_rank: 1,
        recommendation_reason: 'Safest passable option: 0.0 No Travel mi.',
        eta_tier_used: 'instruction_anchors',
        total_distance_miles: 540.0,
        duration_seconds: 28620,
        eta_arrival_utc: '2026-12-15T22:57:00Z',
        eta_arrival_local: '2026-12-15T15:57:00-07:00',
        avg_risk_score: 1.15,
        max_risk_level: 'LOW',
        has_no_travel: false,
        load_escalated_count: 0,
        load_escalated_miles: 0,
        has_uncertain_forecast: false,
        risk_breakdown: {
          low_miles: 540,
          moderate_miles: 0,
          high_miles: 0,
          severe_miles: 0,
          no_travel_miles: 0,
        },
        geometry_geojson: {
          type: 'LineString',
          coordinates: [
            [-104.82, 41.14],
            [-108.55, 39.06],
            [-111.89, 40.76],
          ],
        },
        checkpoints: makeCheckpoints('route_2', false),
        directions: makeDirections(false),
      },
      {
        route_id: 'route_1',
        label: 'I-80 W via Rawlins',
        source: 'api_primary',
        is_recommended: false,
        recommendation_rank: 2,
        recommendation_reason: '50.0 No Travel mi under 38,000 lb load',
        eta_tier_used: 'instruction_anchors',
        total_distance_miles: 438.4,
        duration_seconds: 23760,
        eta_arrival_utc: '2026-12-15T21:36:00Z',
        eta_arrival_local: '2026-12-15T14:36:00-07:00',
        avg_risk_score: 2.1,
        max_risk_level: 'NO_TRAVEL',
        has_no_travel: true,
        load_escalated_count: 1,
        load_escalated_miles: 50,
        has_uncertain_forecast: false,
        risk_breakdown: {
          low_miles: 388.4,
          moderate_miles: 0,
          high_miles: 0,
          severe_miles: 0,
          no_travel_miles: 50,
        },
        geometry_geojson: {
          type: 'LineString',
          coordinates: [
            [-104.82, 41.14],
            [-108.0, 41.6],
            [-111.89, 40.76],
          ],
        },
        checkpoints: makeCheckpoints('route_1', true),
        directions: makeDirections(true),
      },
      {
        route_id: 'route_3',
        label: 'I-84 W / US-30',
        source: 'detour_left',
        is_recommended: false,
        recommendation_rank: 3,
        recommendation_reason: 'Longer northern detour',
        eta_tier_used: 'steps',
        total_distance_miles: 585.0,
        duration_seconds: 31000,
        eta_arrival_utc: '2026-12-15T23:40:00Z',
        eta_arrival_local: '2026-12-15T16:40:00-07:00',
        avg_risk_score: 1.4,
        max_risk_level: 'MODERATE',
        has_no_travel: false,
        load_escalated_count: 0,
        load_escalated_miles: 0,
        has_uncertain_forecast: false,
        risk_breakdown: {
          low_miles: 485,
          moderate_miles: 100,
          high_miles: 0,
          severe_miles: 0,
          no_travel_miles: 0,
        },
        geometry_geojson: {
          type: 'LineString',
          coordinates: [
            [-104.82, 41.14],
            [-108.2, 42.8],
            [-111.89, 40.76],
          ],
        },
        checkpoints: makeCheckpoints('route_3', false),
        directions: makeDirections(false),
      },
    ],
    heatmap: {
      base_utc: '2026-12-15T15:00:00Z',
      hour_count: 49,
      grid: {
        width: 16,
        height: 8,
        bbox: [-112.4, 38.6, -104.2, 43.1],
        merc_y_north: 0.365,
        merc_y_south: 0.383,
        cell_size_miles: 12,
        buffer_miles: 30,
        active_cell_count: activeCount,
      },
      quantization: {
        scheme: 'piecewise_risk_bands_v1',
        stops: [51, 102, 153, 204],
        bands: [0, 51, 102, 153, 204, 255],
        band_labels: ['LOW', 'MODERATE', 'HIGH', 'SEVERE', 'NO_TRAVEL'],
        wind_max_mph: 75,
        rain_max_in_hr: 2,
        snow_max_in_hr: 5,
        wind_stops_mph: [0, 25, 35, 45, 55, 75],
        rain_stops_in_hr: [0, 0.1, 0.25, 0.5, 1, 2],
        snow_stops_in_hr: [0, 0.5, 1, 2, 3, 5],
      },
      cell_indices_b64: makeB64(new Uint8Array(idxBuf)),
      feather_alpha_b64: makeB64(feather),
      frames_risk_b64: makeB64(risk),
      frames_wind_b64: makeB64(wind),
      frames_rain_b64: makeB64(rain),
      frames_snow_b64: makeB64(snow),
    },
  };
}

test('GS-1 route recommendation, 60fps heatmap scrub, layer switches, and zero-DOM checkpoints', async ({
  page,
}) => {
  const payload = buildMockTripResponse(300); // 900 checkpoints across 3 routes

  await page.route('**/api/v1/health/', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' })
  );
  await page.route('**/api/v1/geocode/suggest/**', (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const isDest = q.includes('dallas');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: q,
        provider: 'geoapify',
        suggestions: [
          isDest
            ? {
                label: 'Dallas, TX, United States',
                city: 'Dallas',
                state: 'Texas',
                state_code: 'TX',
                lat: 32.7767,
                lng: -96.797,
                timezone_iana: 'America/Chicago',
              }
            : {
                label: 'Chicago, IL, United States',
                city: 'Chicago',
                state: 'Illinois',
                state_code: 'IL',
                lat: 41.8781,
                lng: -87.6298,
                timezone_iana: 'America/Chicago',
              },
        ],
      }),
    });
  });
  await page.route('**/api/v1/trips/analyze/', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    })
  );
  // Keep OpenFreeMap offline-deterministic in headless CI
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
    })
  );

  await page.goto('/');
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: /Route Heavy Loads Around Severe Weather Before Dispatch/i,
    })
  ).toBeVisible();

  // Verify hero interactive load-weight rule toggle works before entering dashboard
  await expect(page.getByTestId('hero-i80-status')).toContainText('NO TRAVEL');
  await page.getByTestId('hero-weight-25000').click();
  await expect(page.getByTestId('hero-i80-status')).toContainText('SEVERE');

  await page.getByTestId('hero-launch-dashboard-cta').click();
  await expect(page).toHaveURL(/\/dashboard$/);

  // Enter ANY arbitrary city pair without needing predefined defaults
  await page.locator('#trip-origin').fill('Chicago, IL');
  await page.locator('#trip-destination').fill('Dallas, TX');
  await page.getByTestId('analyze-routes-btn').click();

  await expect(page.getByTestId('route-card-list')).toBeVisible();
  await expect(page.getByTestId('nws-alerts-banner')).toContainText('High Wind Warning');
  await expect(page.getByTestId('route-card-route_2')).toContainText('RECOMMENDED');
  await expect(page.getByTestId('route-card-route_1')).toContainText('NO TRAVEL TRIGGERED');
  await expect(page.getByTestId('route-gmaps-link-route_2')).toHaveAttribute(
    'href',
    /^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/
  );
  await expect(page.getByTestId('top-google-maps-link')).toHaveAttribute('href', /waypoints=/);

  // Verify interactive Wind & Load Profile and Hazard Windows deck tabs
  await page.getByTestId('deck-tab-profile').click();
  await expect(page.getByTestId('wind-profile-panel')).toBeVisible();
  await page.getByTestId('deck-tab-segments').click();
  await expect(page.getByTestId('hazard-windows-panel')).toBeVisible();
  await page.getByTestId('deck-tab-heatmap').click();

  // Assert zero DOM checkpoint markers even with 900 total checkpoints (only Origin A + Dest B)
  const domMarkers = await page.locator('.maplibregl-marker').count();
  expect(domMarkers).toBeLessThanOrEqual(2);

  // Verify Google-Maps-style turn-by-turn Directions navigation & HUD stepping
  await page.getByTestId('route-directions-btn-route_2').click();
  await expect(page.getByTestId('directions-panel')).toBeVisible();
  await expect(page.getByTestId('navigation-hud-banner')).toContainText('Depart West on I-80 W');
  await page.getByRole('button', { name: 'Next turn step' }).click();
  await expect(page.getByTestId('navigation-hud-banner')).toContainText(
    'Merge onto I-70 W toward Grand Junction'
  );
  await page.getByTestId('exit-navigation-btn').click();
  await expect(page.getByTestId('navigation-hud-banner')).toBeHidden();
  await page.getByTestId('sidebar-tab-routes').click();

  // Run 4x heatmap playback and check JS frame rendering budget
  await page.getByTestId('speed-4x').click();
  await page.getByTestId('heatmap-play-btn').click();
  await page.waitForTimeout(900);
  await page.getByTestId('heatmap-play-btn').click();

  const perf = await page.evaluate(() => window.__SPOTTER_PERF__);
  expect(perf).toBeDefined();
  expect(perf!.framesRendered).toBeGreaterThan(5);
  const sorted = [...perf!.samplesMs].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)] ?? 0;
  expect(p95).toBeLessThanOrEqual(8.0);

  // Layer switching, theme toggle & back-to-home navigation
  await page.getByTestId('layer-tab-snow').click();
  await expect(page.getByText('Snowfall (in/hr)')).toBeVisible();
  await page.getByTestId('theme-toggle-btn').click();

  await page.getByTestId('back-to-home-link').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(
    page.getByRole('heading', {
      level: 1,
      name: /Route Heavy Loads Around Severe Weather Before Dispatch/i,
    })
  ).toBeVisible();
});

test('landing corridor preset launches dashboard analysis cleanly', async ({ page }) => {
  const payload = buildMockTripResponse(20);
  await page.route('**/api/v1/health/', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' })
  );
  await page.route('**/api/v1/geocode/suggest/**', (route) => {
    const url = new URL(route.request().url());
    const q = (url.searchParams.get('q') ?? '').toLowerCase();
    const isDest = q.includes('dallas');
    return route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        query: q,
        provider: 'geoapify',
        suggestions: [
          isDest
            ? {
                label: 'Dallas, TX, United States',
                city: 'Dallas',
                state: 'Texas',
                state_code: 'TX',
                lat: 32.7767,
                lng: -96.797,
                timezone_iana: 'America/Chicago',
              }
            : {
                label: 'Chicago, IL, United States',
                city: 'Chicago',
                state: 'Illinois',
                state_code: 'IL',
                lat: 41.8781,
                lng: -87.6298,
                timezone_iana: 'America/Chicago',
              },
        ],
      }),
    });
  });
  await page.route('**/api/v1/trips/analyze/', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify(payload),
    })
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
    })
  );

  await page.goto('/');
  await page.getByTestId('landing-preset-gs1-i80-wind').click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByTestId('route-card-list')).toBeVisible({ timeout: 15_000 });
});

test('mobile viewport 375x812 renders landing and dashboard without horizontal overflow', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.route('**/api/v1/health/', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"status":"ok"}' })
  );
  await page.route('https://tiles.openfreemap.org/**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ version: 8, sources: {}, layers: [] }),
    })
  );

  await page.goto('/');
  const landingOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(landingOverflow).toBe(false);

  await page.goto('/dashboard');
  const dashboardOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
  expect(dashboardOverflow).toBe(false);
});
