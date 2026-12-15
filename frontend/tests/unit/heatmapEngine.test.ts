import { describe, expect, it } from 'vitest';
import type { HeatmapPayload } from '../../src/api/types';
import {
  buildMetricLuts,
  createHeatmapEngine,
  decodeBase64ToUint16LE,
  paintHeatmapImageData,
  packRgba,
} from '../../src/map/heatmapEngine';

function toBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]!);
  }
  return window.btoa(bin);
}

describe('heatmapEngine', () => {
  it('decodes little-endian uint16 indices and verifies LUT threshold stops', () => {
    const idxBuf = new ArrayBuffer(4);
    const view = new DataView(idxBuf);
    view.setUint16(0, 0, true);
    view.setUint16(2, 5, true);
    const decoded = decodeBase64ToUint16LE(toBase64(new Uint8Array(idxBuf)));
    expect(Array.from(decoded)).toEqual([0, 5]);

    const luts = buildMetricLuts('dark');
    // Rain and Snow dry sky (value 0) must remain completely transparent
    expect((luts.rain[0]! >>> 24) & 0xff).toBe(0);
    expect((luts.snow[0]! >>> 24) & 0xff).toBe(0);

    // Risk stops at 51 (Mod), 102 (High), 153 (Severe), 204 (No Travel) must all be distinct
    const colors = [50, 51, 102, 153, 204].map((v) => luts.risk[v]);
    expect(new Set(colors).size).toBe(5);
    expect(packRgba(10, 20, 30, 255)).not.toBe(0);
  });

  it('paints interpolated hourly frames with edge feather alpha', () => {
    const idxBuf = new ArrayBuffer(2);
    new DataView(idxBuf).setUint16(0, 1, true);
    const feather = new Uint8Array([255]);
    const framesRisk = new Uint8Array(49);
    framesRisk[0] = 0; // Low
    framesRisk[1] = 204; // No Travel

    const payload: HeatmapPayload = {
      base_utc: '2026-12-15T15:00:00Z',
      hour_count: 49,
      grid: {
        width: 2,
        height: 2,
        bbox: [-105, 40, -104, 41],
        merc_y_north: 0.37,
        merc_y_south: 0.38,
        cell_size_miles: 5,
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
      cell_indices_b64: toBase64(new Uint8Array(idxBuf)),
      feather_alpha_b64: toBase64(feather),
      frames_risk_b64: toBase64(framesRisk),
      frames_wind_b64: toBase64(framesRisk),
      frames_rain_b64: toBase64(new Uint8Array(49)),
      frames_snow_b64: toBase64(new Uint8Array(49)),
    };

    const engine = createHeatmapEngine(payload, 'dark');
    const img = paintHeatmapImageData(engine, 0.5, 'risk');
    // Pixel 0 is outside active corridor (alpha 0); pixel 1 has interpolated High color (alpha > 100)
    expect(img.data[3]).toBe(0);
    expect(img.data[7]).toBeGreaterThan(100);
  });
});
