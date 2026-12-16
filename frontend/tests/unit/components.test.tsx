import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RouteOption } from '../../src/api/types';
import { LandingPage } from '../../src/components/landing/LandingPage';
import { RouteCard } from '../../src/components/routes/RouteCard';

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
