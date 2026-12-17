import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RouteOption, TripAnalyzeResponse } from '../../src/api/types';
import { DepartureTimePicker } from '../../src/components/input/DepartureTimePicker';
import { LandingPage } from '../../src/components/landing/LandingPage';
import { CorridorAnalyticsDeck } from '../../src/components/routes/CorridorAnalyticsDeck';
import { DirectionsPanel } from '../../src/components/routes/DirectionsPanel';
import { RouteCard } from '../../src/components/routes/RouteCard';
import { NavigationHudBanner } from '../../src/components/map/NavigationHudBanner';
import { useTripStore } from '../../src/store/useTripStore';

const sampleRoute: RouteOption = {
  route_id: 'route_1',
  label: 'I-80 W via Rawlins',
  source: 'api_primary',
  is_recommended: false,
  recommendation_rank: 2,
  recommendation_reason: '50.0 No Travel mi under 38,000 lb load',
  eta_tier_used: 'instruction_anchors',
  total_distance_miles: 438.4,
  duration_seconds: 23760,
  eta_arrival_utc: '2026-12-15T22:00:00Z',
  eta_arrival_local: '2026-12-15T15:00:00-07:00',
  avg_risk_score: 2.45,
  max_risk_level: 'NO_TRAVEL',
  has_no_travel: true,
  load_escalated_count: 2,
  load_escalated_miles: 50,
  has_uncertain_forecast: false,
  risk_breakdown: {
    low_miles: 300,
    moderate_miles: 88.4,
    high_miles: 0,
    severe_miles: 0,
    no_travel_miles: 50,
  },
  geometry_geojson: {
    type: 'LineString',
    coordinates: [
      [-104.82, 41.14],
      [-111.89, 40.76],
    ],
  },
  checkpoints: [],
};

describe('RouteCard', () => {
  it('renders NO TRAVEL safety banner and departure advisory action', () => {
    const onApplyAdvisory = vi.fn();
    render(
      <RouteCard
        route={sampleRoute}
        isSelected={false}
        advisory={{
          delay_hours: 4,
          suggested_departure_utc: '2026-12-15T19:00:00Z',
          suggested_departure_local: '2026-12-15T12:00:00-07:00',
          suggested_route_id: 'route_1',
          expected_no_travel_miles: 0,
          reason: 'Delaying +4h clears high winds.',
        }}
        onSelect={vi.fn()}
        onHover={vi.fn()}
        onApplyAdvisory={onApplyAdvisory}
      />
    );

    expect(screen.getByRole('alert')).toHaveTextContent('NO TRAVEL TRIGGERED');
    expect(screen.getByText('2 Load Escalated')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Apply \+4h Departure/i }));
    expect(onApplyAdvisory).toHaveBeenCalledTimes(1);
  });
});

describe('LandingPage', () => {
  it('renders hero simulator, risk matrix, and routes to dashboard or preset', () => {
    const onNavigateDashboard = vi.fn();
    const onLaunchPreset = vi.fn();
    const onPreloadDashboard = vi.fn();

    render(
      <LandingPage
        onNavigateDashboard={onNavigateDashboard}
        onLaunchPreset={onLaunchPreset}
        onPreloadDashboard={onPreloadDashboard}
      />
    );

    expect(
      screen.getByRole('heading', {
        level: 1,
        name: /Route Heavy Loads Around Severe Weather Before Dispatch/i,
      })
    ).toBeInTheDocument();

    // Default 38k lb escalates I-80 to NO TRAVEL; switching to 25k lb drops to SEVERE
    expect(screen.getByTestId('hero-i80-status')).toHaveTextContent('NO TRAVEL');
    fireEvent.click(screen.getByTestId('hero-weight-25000'));
    expect(screen.getByTestId('hero-i80-status')).toHaveTextContent('SEVERE');

    // Semantic risk matrix table renders
    expect(screen.getByRole('table')).toBeInTheDocument();
    expect(screen.getByText('Sustained Wind (mph)')).toBeInTheDocument();

    // Primary CTA launches dashboard
    fireEvent.click(screen.getByTestId('hero-launch-dashboard-cta'));
    expect(onNavigateDashboard).toHaveBeenCalledTimes(1);

    // Preset corridor button launches chosen corridor preset
    fireEvent.click(screen.getByTestId('landing-preset-gs1-i80-wind'));
    expect(onLaunchPreset).toHaveBeenCalledTimes(1);
    expect(onLaunchPreset.mock.calls[0]?.[0]).toMatchObject({ id: 'gs1-i80-wind' });
  });
});

describe('DepartureTimePicker & CorridorAnalyticsDeck', () => {
  it('toggles between Live and Scheduled departure modes', () => {
    const onModeChange = vi.fn();
    const onChange = vi.fn();
    const { rerender } = render(
      <DepartureTimePicker
        mode="live"
        onModeChange={onModeChange}
        value="2026-12-15T12:00"
        onChange={onChange}
        originTimezone="America/Chicago"
      />
    );

    expect(screen.getByText(/Real-time conditions \+ 48h forecast from now/i)).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('departure-mode-scheduled'));
    expect(onModeChange).toHaveBeenCalledWith('scheduled');

    rerender(
      <DepartureTimePicker
        mode="scheduled"
        onModeChange={onModeChange}
        value="2026-12-15T12:00"
        onChange={onChange}
        originTimezone="America/Chicago"
      />
    );
    expect(screen.getByRole('button', { name: '+2h' })).toBeInTheDocument();
  });

  it('switches analytics tabs between Wind Profile and Hazard Windows cleanly', () => {
    const initial = useTripStore.getState();
    expect(initial.origin).toBeNull();
    expect(initial.destination).toBeNull();
    expect(initial.hasUrlHydratedTrip).toBe(false);
    expect(initial.loadWeightLbs).toBe(38_000);

    const routeWithTelemetry: RouteOption = {
      ...sampleRoute,
      checkpoints: [
        {
          checkpoint_index: 0,
          mile_marker: 0,
          segment_miles_weight: 25,
          lat: 41.14,
          lng: -104.82,
          eta_utc: '2026-12-15T15:00:00Z',
          eta_local: '2026-12-15T08:00:00-07:00',
          eta_offset_hours: 0,
          timezone_iana: 'America/Denver',
          timezone_abbr: 'MST',
          wind_mph: 18,
          wind_gust_mph: 25,
          wind_direction_deg: 280,
          wind_compass: 'W',
          route_bearing_deg: 270,
          crosswind_mph: 3,
          temperature_f: 36,
          visibility_miles: 10,
          freezing_precip_risk: false,
          rain_in_hr: 0,
          snow_in_hr: 0,
          weather_status: 'ok',
          gust_advisory: false,
          base_risk: 'LOW',
          final_risk: 'LOW',
          load_escalated: false,
          dominant_hazard: 'NONE',
          triggered_rules: [],
        },
        {
          checkpoint_index: 1,
          mile_marker: 25,
          segment_miles_weight: 25,
          lat: 41.2,
          lng: -105.5,
          eta_utc: '2026-12-15T16:00:00Z',
          eta_local: '2026-12-15T09:00:00-07:00',
          eta_offset_hours: 1,
          timezone_iana: 'America/Denver',
          timezone_abbr: 'MST',
          wind_mph: 47,
          wind_gust_mph: 58,
          wind_direction_deg: 330,
          wind_compass: 'NNW',
          route_bearing_deg: 270,
          crosswind_mph: 39,
          temperature_f: 28,
          visibility_miles: 6,
          freezing_precip_risk: true,
          rain_in_hr: 0,
          snow_in_hr: 0.4,
          weather_status: 'ok',
          gust_advisory: false,
          base_risk: 'SEVERE',
          final_risk: 'NO_TRAVEL',
          load_escalated: true,
          dominant_hazard: 'WIND',
          triggered_rules: [
            {
              code: 'LOAD_WIND_45_54_OVER_30K',
              category: 'load',
              from_risk: 'SEVERE',
              to_risk: 'NO_TRAVEL',
              reason: 'Wind 47.0 mph + >30k lb load -> No Travel',
            },
          ],
        },
      ],
    };

    const mockAnalysis = {
      request_id: 'req_unit',
      meta: {
        routing_provider: 'tomtom',
        weather_source: 'open_meteo',
        weather_grid_deg: 0.1,
        weather_nodes_fetched: 2,
        cache_hits: { route: false, weather_nodes: 0 },
        compute_ms: 100,
        forecast_truncated: false,
        weather_observed_at_utc: '2026-12-15T15:00:00Z',
        active_alerts_count: 1,
      },
      origin: { label: 'Cheyenne, WY', lat: 41.14, lng: -104.82 },
      destination: { label: 'Salt Lake City, UT', lat: 40.76, lng: -111.89 },
      departure_utc: '2026-12-15T15:00:00Z',
      departure_local: '2026-12-15T08:00:00-07:00',
      departure_timezone: 'America/Denver',
      interval_miles: 25,
      load_weight_lbs: 38_000,
      recommended_route_id: 'route_1',
      all_routes_impassable: false,
      winning_criterion: 'safety_no_travel',
      recommendation_rationale: 'Test rationale',
      departure_advisory: null,
      warnings: [],
      active_alerts: [
        {
          event: 'High Wind Warning',
          severity: 'Severe',
          headline: 'High winds along I-80',
          area_desc: 'SE Wyoming',
          expires_utc: '2026-12-15T23:00:00Z',
        },
      ],
      routes: [routeWithTelemetry],
      heatmap: {
        base_utc: '2026-12-15T15:00:00Z',
        hour_count: 49,
        grid: {
          width: 4,
          height: 4,
          bbox: [-112, 38, -104, 42],
          merc_y_north: 0.36,
          merc_y_south: 0.38,
          cell_size_miles: 12,
          buffer_miles: 30,
          active_cell_count: 1,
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
        cell_indices_b64: 'AAA=',
        feather_alpha_b64: '/w==',
        frames_risk_b64: 'AA==',
        frames_wind_b64: 'AA==',
        frames_rain_b64: 'AA==',
        frames_snow_b64: 'AA==',
      },
    } as unknown as TripAnalyzeResponse;

    act(() => {
      useTripStore.setState({
        analysis: mockAnalysis,
        selectedRouteId: 'route_1',
        bottomDeckTab: 'heatmap',
        selectedCheckpointIndex: null,
      });
    });

    render(<CorridorAnalyticsDeck engineRef={{ current: null }} mapRef={{ current: null }} />);

    fireEvent.click(screen.getByTestId('deck-tab-profile'));
    expect(screen.getByTestId('wind-profile-panel')).toBeInTheDocument();
    expect(screen.getByText(/25k: 0 NT/)).toBeInTheDocument();
    expect(screen.getByText(/35k: 1 NT/)).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('deck-tab-segments'));
    expect(screen.getByTestId('hazard-windows-panel')).toBeInTheDocument();
    expect(screen.getByText(/High Wind Warning/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/MP 25–25/));
    expect(useTripStore.getState().selectedCheckpointIndex).toBe(1);

    act(() => {
      useTripStore.setState({
        analysis: null,
        selectedRouteId: null,
        selectedCheckpointIndex: null,
        activeStepIndex: null,
      });
    });
  });

  it('navigates Google-Maps-style turn steps with NavigationHudBanner and DirectionsPanel', () => {
    const dirAnalysis = {
      request_id: 'req_dir',
      meta: {
        routing_provider: 'tomtom',
        weather_source: 'open_meteo',
        weather_grid_deg: 0.1,
        weather_nodes_fetched: 2,
        cache_hits: { route: false, weather_nodes: 0 },
        compute_ms: 80,
        forecast_truncated: false,
      },
      origin: { label: 'Chicago, IL', lat: 41.88, lng: -87.63 },
      destination: { label: 'Denver, CO', lat: 39.74, lng: -104.99 },
      departure_utc: '2026-12-17T12:00:00Z',
      departure_local: '2026-12-17T06:00:00-06:00',
      departure_timezone: 'America/Chicago',
      interval_miles: 25,
      load_weight_lbs: 38_000,
      recommended_route_id: 'route_1',
      all_routes_impassable: false,
      winning_criterion: 'safety_no_travel',
      recommendation_rationale: 'Shortest safe route',
      departure_advisory: null,
      warnings: [],
      routes: [
        {
          ...sampleRoute,
          is_recommended: true,
          recommendation_rank: 1,
          directions: [
            {
              step_index: 0,
              maneuver: 'depart',
              instruction: 'Depart West on I-88 W',
              road_name: 'I-88 W',
              distance_miles: 140.2,
              cumulative_miles: 0,
              duration_seconds: 7200,
              lat: 41.88,
              lng: -87.63,
              bearing_deg: 268,
              eta_local: '2026-12-17T06:00:00-06:00',
              timezone_abbr: 'CST',
              eta_offset_hours: 0,
              weather_risk: 'LOW',
              wind_mph: 14,
              crosswind_mph: 9,
            },
            {
              step_index: 1,
              maneuver: 'turn_left',
              instruction: 'Merge onto I-80 W toward Des Moines',
              road_name: 'I-80 W',
              distance_miles: 200.0,
              cumulative_miles: 140.2,
              duration_seconds: 10800,
              lat: 41.58,
              lng: -90.5,
              bearing_deg: 263,
              eta_local: '2026-12-17T08:00:00-06:00',
              timezone_abbr: 'CST',
              eta_offset_hours: 2,
              weather_risk: 'HIGH',
              wind_mph: 38,
              crosswind_mph: 31,
            },
            {
              step_index: 2,
              maneuver: 'arrive',
              instruction: 'Arrive at Denver, CO',
              road_name: '',
              distance_miles: 0,
              cumulative_miles: 340.2,
              duration_seconds: 0,
              lat: 39.74,
              lng: -104.99,
              bearing_deg: 260,
              eta_local: '2026-12-17T11:00:00-07:00',
              timezone_abbr: 'MST',
              eta_offset_hours: 5,
              weather_risk: 'LOW',
              wind_mph: 12,
              crosswind_mph: 4,
            },
          ],
        },
      ],
      heatmap: {
        base_utc: '2026-12-17T12:00:00Z',
        hour_count: 49,
        grid: {
          width: 4,
          height: 4,
          bbox: [-105, 39, -87, 42],
          merc_y_north: 0.36,
          merc_y_south: 0.38,
          cell_size_miles: 12,
          buffer_miles: 30,
          active_cell_count: 1,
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
        cell_indices_b64: 'AAA=',
        feather_alpha_b64: '/w==',
        frames_risk_b64: 'AA==',
        frames_wind_b64: 'AA==',
        frames_rain_b64: 'AA==',
        frames_snow_b64: 'AA==',
      },
    } as unknown as TripAnalyzeResponse;

    act(() => {
      useTripStore.setState({
        analysis: dirAnalysis,
        selectedRouteId: 'route_1',
        activeStepIndex: null,
        mapPickTarget: null,
      });
    });

    render(
      <>
        <DirectionsPanel />
        <NavigationHudBanner />
      </>
    );

    fireEvent.click(screen.getByTestId('start-navigation-btn'));
    expect(screen.getByTestId('navigation-hud-banner')).toBeInTheDocument();
    expect(screen.getByTestId('navigation-hud-banner')).toHaveTextContent('Depart West on I-88 W');

    fireEvent.click(screen.getByRole('button', { name: 'Next turn step' }));
    expect(screen.getByTestId('navigation-hud-banner')).toHaveTextContent(
      'Merge onto I-80 W toward Des Moines'
    );
    expect(screen.getByTestId('navigation-hud-banner')).toHaveTextContent('HIGH (38 mph)');

    fireEvent.click(screen.getByTestId('exit-navigation-btn'));
    expect(screen.queryByTestId('navigation-hud-banner')).not.toBeInTheDocument();

    act(() => {
      useTripStore.setState({
        analysis: null,
        selectedRouteId: null,
        activeStepIndex: null,
      });
    });
  });
});
