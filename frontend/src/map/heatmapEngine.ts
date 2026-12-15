import type { ImageSource, Map as MapLibreMap } from 'maplibre-gl';
import type { HeatmapMetric, HeatmapPayload, ResolvedTheme } from '../api/types';

export interface HeatmapPerfStats {
  framesRendered: number;
  lastFrameMs: number;
  maxFrameMs: number;
  samplesMs: number[];
}

declare global {
  interface Window {
    __SPOTTER_PERF__?: HeatmapPerfStats;
  }
}

export interface HeatmapEngineState {
  width: number;
  height: number;
  activeCount: number;
  hourCount: number;
  cellIndices: Uint16Array;
  featherAlpha: Uint8Array;
  buffers: Record<HeatmapMetric, Uint8Array>;
  luts: Record<HeatmapMetric, Uint32Array>;
  imageData: ImageData;
  buf32: Uint32Array;
  theme: ResolvedTheme;
}

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new Uint32Array(buf)[0] = 0x0a0b0c0d;
  return new Uint8Array(buf)[0] === 0x0d;
})();

export function packRgba(r: number, g: number, b: number, a: number): number {
  if (IS_LITTLE_ENDIAN) {
    return ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
  }
  return ((r & 0xff) << 24) | ((g & 0xff) << 16) | ((b & 0xff) << 8) | (a & 0xff);
}

export function decodeBase64ToUint8(b64: string): Uint8Array {
  const binary = window.atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function decodeBase64ToUint16LE(b64: string): Uint16Array {
  const bytes = decodeBase64ToUint8(b64);
  const count = bytes.byteLength >> 1;
  const out = new Uint16Array(count);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < count; i++) {
    out[i] = view.getUint16(i * 2, true);
  }
  return out;
}

interface ColorStop {
  pos: number;
  r: number;
  g: number;
  b: number;
  a: number;
}

function buildLut(stops: ColorStop[], transparentAtZero = false): Uint32Array {
  const lut = new Uint32Array(256);
  for (let v = 0; v < 256; v++) {
    if (transparentAtZero && v === 0) {
      lut[0] = 0;
      continue;
    }
    let left = stops[0]!;
    let right = stops[stops.length - 1]!;
    for (let s = 0; s < stops.length - 1; s++) {
      const a = stops[s]!;
      const b = stops[s + 1]!;
      if (v >= a.pos && v <= b.pos) {
        left = a;
        right = b;
        break;
      }
    }
    const span = Math.max(1, right.pos - left.pos);
    const t = Math.max(0, Math.min(1, (v - left.pos) / span));
    const r = Math.round(left.r + (right.r - left.r) * t);
    const g = Math.round(left.g + (right.g - left.g) * t);
    const b = Math.round(left.b + (right.b - left.b) * t);
    const a = Math.round(left.a + (right.a - left.a) * t);
    lut[v] = packRgba(r, g, b, a);
  }
  return lut;
}

// Breakpoints [0, 51, 102, 153, 204, 255] align identically with backend piecewise quantization
export function buildMetricLuts(theme: ResolvedTheme): Record<HeatmapMetric, Uint32Array> {
  const dark = theme === 'dark';
  return {
    risk: buildLut([
      { pos: 0, r: 45, g: 212, b: 191, a: 10 },
      { pos: 50, r: 45, g: 212, b: 191, a: 38 },
      { pos: 51, r: dark ? 251 : 217, g: dark ? 191 : 119, b: dark ? 36 : 6, a: 122 },
      { pos: 101, r: dark ? 251 : 217, g: dark ? 191 : 119, b: dark ? 36 : 6, a: 148 },
      { pos: 102, r: dark ? 249 : 234, g: dark ? 115 : 88, b: dark ? 22 : 12, a: 168 },
      { pos: 152, r: dark ? 249 : 234, g: dark ? 115 : 88, b: dark ? 22 : 12, a: 188 },
      { pos: 153, r: dark ? 239 : 220, g: dark ? 68 : 38, b: dark ? 68 : 38, a: 204 },
      { pos: 203, r: dark ? 239 : 220, g: dark ? 68 : 38, b: dark ? 68 : 38, a: 218 },
      { pos: 204, r: dark ? 217 : 162, g: dark ? 70 : 28, b: dark ? 239 : 175, a: 225 },
      { pos: 255, r: dark ? 232 : 134, g: dark ? 121 : 25, b: dark ? 249 : 143, a: 238 },
    ]),
    wind: buildLut([
      { pos: 0, r: 34, g: 211, b: 238, a: 16 },
      { pos: 50, r: 34, g: 211, b: 238, a: 55 },
      { pos: 51, r: 251, g: 191, b: 36, a: 125 },
      { pos: 102, r: 249, g: 115, b: 22, a: 168 },
      { pos: 153, r: 239, g: 68, b: 68, a: 206 },
      { pos: 204, r: 192, g: 38, b: 211, a: 230 },
      { pos: 255, r: 240, g: 171, b: 252, a: 242 },
    ]),
    rain: buildLut(
      [
        { pos: 0, r: 56, g: 189, b: 248, a: 0 },
        { pos: 12, r: 56, g: 189, b: 248, a: 45 },
        { pos: 51, r: 59, g: 130, b: 246, a: 128 },
        { pos: 102, r: 99, g: 102, b: 241, a: 168 },
        { pos: 153, r: 147, g: 51, b: 234, a: 205 },
        { pos: 204, r: 192, g: 38, b: 211, a: 232 },
        { pos: 255, r: 232, g: 121, b: 249, a: 244 },
      ],
      true
    ),
    snow: buildLut(
      [
        { pos: 0, r: 224, g: 242, b: 254, a: 0 },
        { pos: 12, r: 186, g: 230, b: 253, a: 50 },
        { pos: 51, r: 125, g: 211, b: 252, a: 132 },
        { pos: 102, r: 129, g: 140, b: 248, a: 170 },
        { pos: 153, r: 168, g: 85, b: 247, a: 208 },
        { pos: 204, r: 192, g: 38, b: 211, a: 232 },
        { pos: 255, r: 245, g: 208, b: 254, a: 244 },
      ],
      true
    ),
  };
}

export function createHeatmapEngine(
  payload: HeatmapPayload,
  theme: ResolvedTheme
): HeatmapEngineState {
  const { width, height, active_cell_count: activeCount } = payload.grid;
  const imageData = new ImageData(width, height);
  const buf32 = new Uint32Array(imageData.data.buffer);

  return {
    width,
    height,
    activeCount,
    hourCount: payload.hour_count,
    cellIndices: decodeBase64ToUint16LE(payload.cell_indices_b64),
    featherAlpha: decodeBase64ToUint8(payload.feather_alpha_b64),
    buffers: {
      risk: decodeBase64ToUint8(payload.frames_risk_b64),
      wind: decodeBase64ToUint8(payload.frames_wind_b64),
      rain: decodeBase64ToUint8(payload.frames_rain_b64),
      snow: decodeBase64ToUint8(payload.frames_snow_b64),
    },
    luts: buildMetricLuts(theme),
    imageData,
    buf32,
    theme,
  };
}

export function updateEngineTheme(engine: HeatmapEngineState, theme: ResolvedTheme): void {
  if (engine.theme === theme) return;
  engine.theme = theme;
  engine.luts = buildMetricLuts(theme);
}

export function paintHeatmapImageData(
  engine: HeatmapEngineState,
  hourFloat: number,
  metric: HeatmapMetric
): ImageData {
  const { activeCount, hourCount, cellIndices, featherAlpha, luts, buffers, imageData, buf32 } =
    engine;
  const maxHour = Math.max(0, hourCount - 1);
  const clamped = Math.max(0, Math.min(maxHour, hourFloat));
  const h0 = Math.floor(clamped);
  const h1 = Math.min(maxHour, h0 + 1);
  const frac = clamped - h0;

  const metricBuf = buffers[metric];
  const lut = luts[metric];
  const off0 = h0 * activeCount;
  const off1 = h1 * activeCount;

  for (let i = 0; i < activeCount; i++) {
    const v0 = metricBuf[off0 + i] ?? 0;
    const v1 = metricBuf[off1 + i] ?? 0;
    const v = frac === 0 ? v0 : (v0 + (v1 - v0) * frac + 0.5) | 0;
    const basePacked = lut[v] ?? 0;
    const baseA = IS_LITTLE_ENDIAN ? (basePacked >>> 24) & 0xff : basePacked & 0xff;
    const prod = baseA * (featherAlpha[i] ?? 0);
    const finalA = (prod + (prod >> 8) + 128) >> 8;

    const idx = cellIndices[i] ?? 0;
    if (IS_LITTLE_ENDIAN) {
      buf32[idx] = (basePacked & 0x00ffffff) | (finalA << 24);
    } else {
      buf32[idx] = (basePacked & 0xffffff00) | (finalA & 0xff);
    }
  }
  return imageData;
}

export function renderHeatmapFrame(
  engine: HeatmapEngineState | null,
  hourFloat: number,
  metric: HeatmapMetric,
  map: MapLibreMap | null
): void {
  if (!engine || !map) return;
  const source = map.getSource<ImageSource>('corridor-weather');
  if (!source) return;

  const t0 = performance.now();
  const img = paintHeatmapImageData(engine, hourFloat, metric);
  source.updateImage({ image: img });
  const dt = performance.now() - t0;

  if (!window.__SPOTTER_PERF__) {
    window.__SPOTTER_PERF__ = {
      framesRendered: 0,
      lastFrameMs: 0,
      maxFrameMs: 0,
      samplesMs: [],
    };
  }
  const perf = window.__SPOTTER_PERF__;
  perf.framesRendered += 1;
  perf.lastFrameMs = dt;
  if (dt > perf.maxFrameMs) perf.maxFrameMs = dt;
  if (perf.samplesMs.length < 300) {
    perf.samplesMs.push(dt);
  }
}
