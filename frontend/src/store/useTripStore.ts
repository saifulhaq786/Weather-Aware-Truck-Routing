import { create } from 'zustand';
import { analyzeTripRoutes } from '../api/trips';
import {
  ApiClientError,
  type BasemapStyle,
  type HeatmapMetric,
  type MapProjectionMode,
  type PlaceSelection,
  type ResolvedTheme,
  type SamplingInterval,
  type ThemePreference,
  type TripAnalyzeResponse,
} from '../api/types';
import { formatUtcForDatetimeLocal, getNextRoundedHourLocalValue } from '../utils/formatters';

export interface GoldenPreset {
  id: string;
  title: string;
  subtitle: string;
  origin: PlaceSelection;
  destination: PlaceSelection;
  loadWeightLbs: number;
  intervalMiles: SamplingInterval;
}

export const GOLDEN_PRESETS: GoldenPreset[] = [
  {
    id: 'gs1-i80-wind',
    title: 'Cheyenne → Salt Lake City',
    subtitle: 'I-80 high-wind corridor · 38k lb (>30k load rule)',
    origin: {
      label: 'Cheyenne, WY',
      lat: 41.139981,
      lng: -104.820246,
      timezone_iana: 'America/Denver',
    },
    destination: {
      label: 'Salt Lake City, UT',
      lat: 40.760779,
      lng: -111.891047,
      timezone_iana: 'America/Denver',
    },
    loadWeightLbs: 38_000,
    intervalMiles: 25,
  },
  {
    id: 'gs2-i70-snow',
    title: 'Denver → Grand Junction',
    subtitle: 'I-70 mountain pass · 10 mi detail · 35k lb',
    origin: {
      label: 'Denver, CO',
      lat: 39.739236,
      lng: -104.990251,
      timezone_iana: 'America/Denver',
    },
    destination: {
      label: 'Grand Junction, CO',
      lat: 39.06387,
      lng: -108.550649,
      timezone_iana: 'America/Denver',
    },
    loadWeightLbs: 35_000,
    intervalMiles: 10,
  },
  {
    id: 'gs3-i95-rain',
    title: 'New York → Charlotte',
    subtitle: 'Coastal I-95 vs Inland I-81 · 32k lb',
    origin: {
      label: 'New York, NY',
      lat: 40.712776,
      lng: -74.005974,
      timezone_iana: 'America/New_York',
    },
    destination: {
      label: 'Charlotte, NC',
      lat: 35.227085,
      lng: -80.843124,
      timezone_iana: 'America/New_York',
    },
    loadWeightLbs: 32_000,
    intervalMiles: 25,
  },
  {
    id: 'gs4-cross-country',
    title: 'Seattle → Miami (Cross-Country)',
    subtitle: '4 timezones · >48h drive · 10 mi WebGL LOD · 42k lb',
    origin: {
      label: 'Seattle, WA',
      lat: 47.606209,
      lng: -122.332069,
      timezone_iana: 'America/Los_Angeles',
    },
    destination: {
      label: 'Miami, FL',
      lat: 25.761681,
      lng: -80.191788,
      timezone_iana: 'America/New_York',
    },
    loadWeightLbs: 42_000,
    intervalMiles: 10,
  },
  {
    id: 'gs5-alps-global',
    title: 'Munich → Milan (Alpine Global)',
    subtitle: 'Brenner Pass Europe · Global OSM/Open-Meteo · 42k lb',
    origin: {
      label: 'Munich, Bavaria, Germany',
      lat: 48.135125,
      lng: 11.581981,
      timezone_iana: 'Europe/Berlin',
    },
    destination: {
      label: 'Milan, Lombardy, Italy',
      lat: 45.464204,
      lng: 9.189982,
      timezone_iana: 'Europe/Rome',
    },
    loadWeightLbs: 42_000,
    intervalMiles: 25,
  },
];

function getInitialThemePref(): ThemePreference {
  try {
    const saved = window.localStorage.getItem('spotter-color-scheme');
    if (saved === 'light' || saved === 'dark') return saved;
  } catch {
    // ignore storage errors
  }
  return 'light';
}

function resolveTheme(pref: ThemePreference): ResolvedTheme {
  if (pref === 'dark') return 'dark';
  return 'light';
}

function applyThemeToMeta(pref: ThemePreference): void {
  const resolved = resolveTheme(pref);
  if (typeof document !== 'undefined') {
    document.documentElement.classList.toggle('dark', resolved === 'dark');
    document.documentElement.style.colorScheme = resolved;
    const meta = document.querySelector('meta[name="color-scheme"]');
    if (meta) {
      meta.setAttribute('content', resolved);
    }
  }
  try {
    window.localStorage.setItem('spotter-color-scheme', resolved);
  } catch {
    // ignore
  }
}

interface TripState {
  origin: PlaceSelection | null;
  destination: PlaceSelection | null;
  departureLocal: string;
  loadWeightLbs: number;
  intervalMiles: SamplingInterval;

  analysis: TripAnalyzeResponse | null;
  isLoading: boolean;
  error: { code: string; message: string } | null;

  selectedRouteId: string | null;
  hoveredRouteId: string | null;
  selectedCheckpointIndex: number | null;
  isComparisonOpen: boolean;

  heatmapMetric: HeatmapMetric;
  heatmapVisible: boolean;
  heatmapOpacity: number;
  sliderHour: number;
  isPlaying: boolean;
  playbackSpeed: 1 | 2 | 4;

  themePref: ThemePreference;
  resolvedTheme: ResolvedTheme;
  basemapStyle: BasemapStyle;
  mapProjection: MapProjectionMode;
  fitBoundsNonce: number;

  setOrigin: (place: PlaceSelection | null) => void;
  setDestination: (place: PlaceSelection | null) => void;
  swapOriginDestination: () => void;
  setDepartureLocal: (val: string) => void;
  setLoadWeightLbs: (val: number) => void;
  setIntervalMiles: (val: SamplingInterval) => void;

  setSelectedRouteId: (routeId: string | null) => void;
  setHoveredRouteId: (routeId: string | null) => void;
  setSelectedCheckpointIndex: (idx: number | null) => void;
  setComparisonOpen: (open: boolean) => void;

  setHeatmapMetric: (metric: HeatmapMetric) => void;
  setHeatmapVisible: (visible: boolean) => void;
  setHeatmapOpacity: (opacity: number) => void;
  setSliderHour: (hour: number) => void;
  setIsPlaying: (playing: boolean) => void;
  setPlaybackSpeed: (speed: 1 | 2 | 4) => void;

  toggleTheme: () => void;
  setBasemapStyle: (style: BasemapStyle) => void;
  setMapProjection: (projection: MapProjectionMode) => void;
  triggerFitBounds: () => void;
  syncSystemTheme: () => void;
  clearError: () => void;

  runAnalysis: (departureIsoOverride?: string) => Promise<void>;
  applyGoldenPreset: (preset: GoldenPreset) => Promise<void>;
  applyDepartureAdvisory: () => Promise<void>;
}

let activeController: AbortController | null = null;
const initialPref: ThemePreference =
  typeof window !== 'undefined' ? getInitialThemePref() : 'light';
const initialResolved = resolveTheme(initialPref);

export const useTripStore = create<TripState>((set, get) => ({
  origin: GOLDEN_PRESETS[0]!.origin,
  destination: GOLDEN_PRESETS[0]!.destination,
  departureLocal: getNextRoundedHourLocalValue(),
  loadWeightLbs: 38_000,
  intervalMiles: 25,

  analysis: null,
  isLoading: false,
  error: null,

  selectedRouteId: null,
  hoveredRouteId: null,
  selectedCheckpointIndex: null,
  isComparisonOpen: false,

  heatmapMetric: 'risk',
  heatmapVisible: true,
  heatmapOpacity: 0.65,
  sliderHour: 0,
  isPlaying: false,
  playbackSpeed: 1,

  themePref: initialPref,
  resolvedTheme: initialResolved,
  basemapStyle: initialResolved === 'dark' ? 'dark' : 'liberty',
  mapProjection: 'mercator',
  fitBoundsNonce: 0,

  setOrigin: (origin) => set({ origin }),
  setDestination: (destination) => set({ destination }),
  swapOriginDestination: () =>
    set((s) => ({
      origin: s.destination,
      destination: s.origin,
    })),
  setDepartureLocal: (departureLocal) => set({ departureLocal }),
  setLoadWeightLbs: (loadWeightLbs) => set({ loadWeightLbs }),
  setIntervalMiles: (intervalMiles) => set({ intervalMiles }),

  setSelectedRouteId: (selectedRouteId) => set({ selectedRouteId, selectedCheckpointIndex: null }),
  setHoveredRouteId: (hoveredRouteId) => set({ hoveredRouteId }),
  setSelectedCheckpointIndex: (selectedCheckpointIndex) => set({ selectedCheckpointIndex }),
  setComparisonOpen: (isComparisonOpen) => set({ isComparisonOpen }),

  setHeatmapMetric: (heatmapMetric) => set({ heatmapMetric }),
  setHeatmapVisible: (heatmapVisible) => set({ heatmapVisible }),
  setHeatmapOpacity: (heatmapOpacity) => set({ heatmapOpacity }),
  setSliderHour: (hour) => set({ sliderHour: Math.max(0, Math.min(48, hour)) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),

  setBasemapStyle: (basemapStyle) =>
    set((s) => {
      if (basemapStyle === 'dark' && s.resolvedTheme !== 'dark') {
        applyThemeToMeta('dark');
        return { basemapStyle, themePref: 'dark', resolvedTheme: 'dark' };
      }
      if (
        (basemapStyle === 'liberty' || basemapStyle === 'positron') &&
        s.resolvedTheme === 'dark'
      ) {
        applyThemeToMeta('light');
        return { basemapStyle, themePref: 'light', resolvedTheme: 'light' };
      }
      return { basemapStyle };
    }),
  setMapProjection: (mapProjection) => set({ mapProjection }),
  triggerFitBounds: () => set((s) => ({ fitBoundsNonce: s.fitBoundsNonce + 1 })),

  toggleTheme: () =>
    set((s) => {
      const target: ResolvedTheme = s.resolvedTheme === 'dark' ? 'light' : 'dark';
      applyThemeToMeta(target);
      const nextBasemap: BasemapStyle =
        s.basemapStyle === 'satellite' ? 'satellite' : target === 'dark' ? 'dark' : 'liberty';
      return { themePref: target, resolvedTheme: target, basemapStyle: nextBasemap };
    }),

  syncSystemTheme: () =>
    set((s) => ({
      resolvedTheme: resolveTheme(s.themePref),
    })),

  clearError: () => set({ error: null }),

  runAnalysis: async (departureIsoOverride?: string) => {
    const { origin, destination, departureLocal, loadWeightLbs, intervalMiles } = get();
    if (!origin || !destination) {
      set({ error: { code: 'VALIDATION_ERROR', message: 'Select valid origin and destination.' } });
      return;
    }

    activeController?.abort();
    activeController = new AbortController();
    set({ isLoading: true, error: null, isPlaying: false });

    try {
      const result = await analyzeTripRoutes(
        {
          origin: { label: origin.label, lat: origin.lat, lng: origin.lng },
          destination: { label: destination.label, lat: destination.lat, lng: destination.lng },
          // Send naive local string when typed in origin's picker so backend resolves origin IANA TZ + DST
          departure_utc: departureIsoOverride ?? departureLocal,
          load_weight_lbs: loadWeightLbs,
          interval_miles: intervalMiles,
          heatmap_width: 192,
          heatmap_height: 128,
        },
        activeController.signal
      );

      set({
        analysis: result,
        isLoading: false,
        selectedRouteId: result.recommended_route_id,
        selectedCheckpointIndex: null,
        sliderHour: 0,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      if (err instanceof ApiClientError) {
        set({ isLoading: false, error: { code: err.code, message: err.message } });
        return;
      }
      set({
        isLoading: false,
        error: {
          code: 'UNKNOWN_ERROR',
          message: err instanceof Error ? err.message : 'Unable to analyze routes.',
        },
      });
    }
  },

  applyGoldenPreset: async (preset: GoldenPreset) => {
    const nextHourLocal = getNextRoundedHourLocalValue();
    set({
      origin: preset.origin,
      destination: preset.destination,
      loadWeightLbs: preset.loadWeightLbs,
      intervalMiles: preset.intervalMiles,
      departureLocal: nextHourLocal,
    });
    await get().runAnalysis();
  },

  applyDepartureAdvisory: async () => {
    const advisory = get().analysis?.departure_advisory;
    const originTz = get().analysis?.departure_timezone;
    if (!advisory) return;
    const localVal = formatUtcForDatetimeLocal(advisory.suggested_departure_utc, originTz);
    set({ departureLocal: localVal });
    await get().runAnalysis(advisory.suggested_departure_utc);
  },
}));
