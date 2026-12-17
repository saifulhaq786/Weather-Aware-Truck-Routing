import { describe, expect, it } from 'vitest';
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
});
