import { describe, expect, it } from 'vitest';
import type { RouteOption } from '../../src/api/types';
import { buildGoogleMapsDirectionsUrl } from '../../src/utils/exportBrief';
import { formatDurationSeconds, formatOffsetHours } from '../../src/utils/formatters';
import { haversineMiles, parseCoordinateInput, validateTripForm } from '../../src/utils/validation';

describe('formatters & validation', () => {
  it('formats durations and offsets cleanly', () => {
    expect(formatDurationSeconds(3600)).toBe('1h');
    expect(formatDurationSeconds(5400)).toBe('1h 30m');
    expect(formatDurationSeconds(1800)).toBe('30m');
    expect(formatOffsetHours(4.75)).toBe('+4h 45m');
  });

  it('validates identical origin/destination, coordinates, live mode, and load bounds', () => {
    const a = { label: 'Cheyenne, WY', lat: 41.14, lng: -104.82 };
    const b = { label: 'Salt Lake City, UT', lat: 40.76, lng: -111.89 };
    expect(haversineMiles(a.lat, a.lng, b.lat, b.lng)).toBeGreaterThan(350);

    const parsed = parseCoordinateInput('41.8781, -87.6298');
    expect(parsed).toMatchObject({ lat: 41.8781, lng: -87.6298 });
    expect(parseCoordinateInput('95.0, 10.0')).toBeNull();
    expect(parseCoordinateInput('Chicago, IL')).toBeNull();

    const futureIso = new Date(Date.now() + 3600_000).toISOString().slice(0, 16);
    const sameRes = validateTripForm(a, a, futureIso, 35_000);
    expect(sameRes.valid).toBe(false);
    expect(sameRes.errors.destination).toMatch(/1 mile/);

    const okRes = validateTripForm(a, b, futureIso, 38_000);
    expect(okRes.valid).toBe(true);

    const liveRes = validateTripForm(a, b, '1999-01-01T00:00', 38_000, 'live');
    expect(liveRes.valid).toBe(true);
  });

  it('builds valid Google Maps directions URLs with optimal route waypoints', () => {
    const url = buildGoogleMapsDirectionsUrl(
      { lat: 41.13998, lng: -104.82025 },
      { lat: 40.76078, lng: -111.89105 },
      {
        geometry_geojson: {
          type: 'LineString',
          coordinates: [
            [-104.82025, 41.13998],
            [-106.1, 40.2],
            [-108.55, 39.06],
            [-110.2, 39.8],
            [-111.89105, 40.76078],
          ],
        },
      } as RouteOption
    );
    const parsed = new URL(url);
    expect(parsed.origin).toBe('https://www.google.com');
    expect(parsed.pathname).toBe('/maps/dir/');
    expect(parsed.searchParams.get('api')).toBe('1');
    expect(parsed.searchParams.get('travelmode')).toBe('driving');
    expect(parsed.searchParams.get('origin')).toBe('41.13998,-104.82025');
    expect(parsed.searchParams.get('destination')).toBe('40.76078,-111.89105');
    const waypoints = parsed.searchParams.get('waypoints')?.split('|') ?? [];
    expect(waypoints).toHaveLength(3);
    expect(url.length).toBeLessThan(2048);
  });
});
