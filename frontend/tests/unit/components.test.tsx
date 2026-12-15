import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { RouteOption } from '../../src/api/types';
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
