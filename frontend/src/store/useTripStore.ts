import { create } from 'zustand';
import { reverseGeocodeCoords } from '../api/geocode';
import { analyzeTripRoutes } from '../api/trips';
import {
  ApiClientError,
  type BasemapStyle,
  type DepartureMode,
  type HeatmapMetric,
  type MapPickTarget,
  type MapProjectionMode,
  type PlaceSelection,
  type RecentTripItem,
  type ResolvedTheme,
  type SamplingInterval,
  type ThemePreference,
  type TripAnalyzeResponse,
} from '../api/types';
import { formatUtcForDatetimeLocal, getNextRoundedHourLocalValue } from '../utils/formatters';

export type AnalyticsDeckTab = 'heatmap' | 'profile' | 'segments';
export type SidebarTab = 'routes' | 'directions';

const RECENT_TRIPS_KEY = 'spotter-recent-trips';

function loadRecentTrips(): RecentTripItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(RECENT_TRIPS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(0, 5) as RecentTripItem[];
  } catch {
    return [];
  }
}

function saveRecentTrips(items: RecentTripItem[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(RECENT_TRIPS_KEY, JSON.stringify(items.slice(0, 5)));
  } catch {
    // ignore storage quota errors
  }
}

interface HydratedUrlTrip {
  origin: PlaceSelection;
  destination: PlaceSelection;
  loadWeightLbs: number;
  intervalMiles: SamplingInterval;
  departureMode: DepartureMode;
  departureLocal?: string;
}

function parseTripFromUrl(): HydratedUrlTrip | null {
  if (typeof window === 'undefined') return null;
  try {
    const p = new URLSearchParams(window.location.search);
    const fLatRaw = p.get('from_lat');
    const fLngRaw = p.get('from_lng');
    const tLatRaw = p.get('to_lat');
    const tLngRaw = p.get('to_lng');
    if (!fLatRaw || !fLngRaw || !tLatRaw || !tLngRaw) {
      return null;
    }
    const fLat = Number(fLatRaw);
    const fLng = Number(fLngRaw);
    const tLat = Number(tLatRaw);
    const tLng = Number(tLngRaw);
    if (
      !Number.isFinite(fLat) ||
      !Number.isFinite(fLng) ||
      !Number.isFinite(tLat) ||
      !Number.isFinite(tLng) ||
      Math.abs(fLat) > 90 ||
      Math.abs(tLat) > 90 ||
      Math.abs(fLng) > 180 ||
      Math.abs(tLng) > 180
    ) {
      return null;
    }
    const rawIntervalStr = p.get('interval');
    const rawInterval = rawIntervalStr ? Number(rawIntervalStr) : NaN;
    const intervalMiles: SamplingInterval =
      rawInterval === 10 || rawInterval === 25 || rawInterval === 50 ? rawInterval : 25;
    const rawWeightStr = p.get('weight');
    const rawWeight = rawWeightStr ? Number(rawWeightStr) : NaN;
    const loadWeightLbs =
      Number.isFinite(rawWeight) && rawWeight >= 0 && rawWeight <= 120_000 ? rawWeight : 38_000;
    const rawDep = p.get('dep');
    const departureMode: DepartureMode = rawDep && rawDep !== 'now' ? 'scheduled' : 'live';
    return {
      origin: {
        label: p.get('from') || `${fLat.toFixed(3)}, ${fLng.toFixed(3)}`,
        lat: fLat,
        lng: fLng,
        timezone_iana: p.get('from_tz'),
      },
      destination: {
        label: p.get('to') || `${tLat.toFixed(3)}, ${tLng.toFixed(3)}`,
        lat: tLat,
        lng: tLng,
        timezone_iana: p.get('to_tz'),
      },
      loadWeightLbs,
      intervalMiles,
      departureMode,
      departureLocal: departureMode === 'scheduled' && rawDep ? rawDep : undefined,
    };
  } catch {
    return null;
  }
}

function syncUrlWithTrip(
  origin: PlaceSelection,
  destination: PlaceSelection,
  loadWeightLbs: number,
  intervalMiles: SamplingInterval,
  departureMode: DepartureMode,
  departureLocal: string
): void {
  if (typeof window === 'undefined') return;
  if (!window.location.pathname.startsWith('/dashboard')) return;
  try {
    const params = new URLSearchParams({
      from: origin.label,
      from_lat: origin.lat.toFixed(5),
      from_lng: origin.lng.toFixed(5),
      to: destination.label,
      to_lat: destination.lat.toFixed(5),
      to_lng: destination.lng.toFixed(5),
      weight: String(Math.round(loadWeightLbs)),
      interval: String(intervalMiles),
      dep: departureMode === 'live' ? 'now' : departureLocal,
    });
    if (origin.timezone_iana) params.set('from_tz', origin.timezone_iana);
    if (destination.timezone_iana) params.set('to_tz', destination.timezone_iana);
    window.history.replaceState(null, '', `/dashboard?${params.toString()}`);
  } catch {
    // ignore history errors
  }
}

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
  departureMode: DepartureMode;
  departureLocal: string;
  loadWeightLbs: number;
  intervalMiles: SamplingInterval;

  analysis: TripAnalyzeResponse | null;
  isLoading: boolean;
  error: { code: string; message: string } | null;
  hasUrlHydratedTrip: boolean;
  recentTrips: RecentTripItem[];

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
  mapPickTarget: MapPickTarget;
  bottomDeckTab: AnalyticsDeckTab;
  sidebarTab: SidebarTab;
  activeStepIndex: number | null;
  isAutoDriving: boolean;
  autoRotateCamera: boolean;

  setOrigin: (place: PlaceSelection | null) => void;
  setDestination: (place: PlaceSelection | null) => void;
  swapOriginDestination: () => void;
  setDepartureMode: (mode: DepartureMode) => void;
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
  setBottomDeckTab: (tab: AnalyticsDeckTab) => void;
  setSidebarTab: (tab: SidebarTab) => void;
  setActiveStepIndex: (idx: number | null) => void;
  startNavigation: (routeId?: string, stepIndex?: number) => void;
  nextNavigationStep: () => void;
  prevNavigationStep: () => void;
  exitNavigation: () => void;
  setIsAutoDriving: (driving: boolean) => void;
  setAutoRotateCamera: (enabled: boolean) => void;

  toggleTheme: () => void;
  setBasemapStyle: (style: BasemapStyle) => void;
  setMapProjection: (projection: MapProjectionMode) => void;
  triggerFitBounds: () => void;
  setMapPickTarget: (target: MapPickTarget) => void;
  pickLocationFromMap: (lat: number, lng: number) => Promise<void>;
  syncSystemTheme: () => void;
  clearError: () => void;
  resetTrip: () => void;
  loadRecentTrip: (item: RecentTripItem) => Promise<void>;

  runAnalysis: (departureIsoOverride?: string, forceRefresh?: boolean) => Promise<void>;
  refreshLiveAnalysis: () => Promise<void>;
  applyGoldenPreset: (preset: GoldenPreset) => Promise<void>;
  applyDepartureAdvisory: () => Promise<void>;
}

let activeController: AbortController | null = null;
const initialPref: ThemePreference =
  typeof window !== 'undefined' ? getInitialThemePref() : 'light';
const initialResolved = resolveTheme(initialPref);
const initialUrlTrip = parseTripFromUrl();

export const useTripStore = create<TripState>((set, get) => ({
  origin: initialUrlTrip?.origin ?? null,
  destination: initialUrlTrip?.destination ?? null,
  departureMode: initialUrlTrip?.departureMode ?? 'live',
  departureLocal: initialUrlTrip?.departureLocal ?? getNextRoundedHourLocalValue(),
  loadWeightLbs: initialUrlTrip?.loadWeightLbs ?? 38_000,
  intervalMiles: initialUrlTrip?.intervalMiles ?? 25,

  analysis: null,
  isLoading: false,
  error: null,
  hasUrlHydratedTrip: initialUrlTrip !== null,
  recentTrips: loadRecentTrips(),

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
  mapPickTarget: null,
  bottomDeckTab: 'heatmap',
  sidebarTab: 'routes',
  activeStepIndex: null,
  isAutoDriving: false,
  autoRotateCamera: true,

  setOrigin: (origin) => set({ origin }),
  setDestination: (destination) => set({ destination }),
  swapOriginDestination: () =>
    set((s) => ({
      origin: s.destination,
      destination: s.origin,
    })),
  setDepartureMode: (departureMode) => set({ departureMode }),
  setDepartureLocal: (departureLocal) => set({ departureLocal }),
  setLoadWeightLbs: (loadWeightLbs) => set({ loadWeightLbs }),
  setIntervalMiles: (intervalMiles) => set({ intervalMiles }),

  setSelectedRouteId: (selectedRouteId) =>
    set({
      selectedRouteId,
      selectedCheckpointIndex: null,
      activeStepIndex: null,
      isAutoDriving: false,
    }),
  setHoveredRouteId: (hoveredRouteId) => set({ hoveredRouteId }),
  setSelectedCheckpointIndex: (selectedCheckpointIndex) => set({ selectedCheckpointIndex }),
  setComparisonOpen: (isComparisonOpen) => set({ isComparisonOpen }),

  setHeatmapMetric: (heatmapMetric) => set({ heatmapMetric }),
  setHeatmapVisible: (heatmapVisible) => set({ heatmapVisible }),
  setHeatmapOpacity: (heatmapOpacity) => set({ heatmapOpacity }),
  setSliderHour: (hour) => set({ sliderHour: Math.max(0, Math.min(48, hour)) }),
  setIsPlaying: (isPlaying) => set({ isPlaying }),
  setPlaybackSpeed: (playbackSpeed) => set({ playbackSpeed }),
  setBottomDeckTab: (bottomDeckTab) => set({ bottomDeckTab }),
  setSidebarTab: (sidebarTab) => set({ sidebarTab }),
  setActiveStepIndex: (activeStepIndex) => set({ activeStepIndex }),
  startNavigation: (routeId, stepIndex = 0) =>
    set((s) => {
      const targetId = routeId ?? s.selectedRouteId ?? s.analysis?.recommended_route_id ?? null;
      const route = s.analysis?.routes.find((r) => r.route_id === targetId);
      const count = route?.directions?.length ?? 0;
      return {
        selectedRouteId: targetId,
        sidebarTab: 'directions',
        selectedCheckpointIndex: null,
        isAutoDriving: false,
        activeStepIndex: count > 0 ? Math.max(0, Math.min(count - 1, stepIndex)) : null,
      };
    }),
  nextNavigationStep: () =>
    set((s) => {
      const route = s.analysis?.routes.find(
        (r) => r.route_id === (s.selectedRouteId ?? s.analysis?.recommended_route_id)
      );
      const count = route?.directions?.length ?? 0;
      if (count === 0) return {};
      const curr = s.activeStepIndex ?? 0;
      if (curr >= count - 1) return { isAutoDriving: false };
      return { activeStepIndex: curr + 1 };
    }),
  prevNavigationStep: () =>
    set((s) => {
      const curr = s.activeStepIndex ?? 0;
      return { activeStepIndex: Math.max(0, curr - 1), isAutoDriving: false };
    }),
  exitNavigation: () =>
    set((s) => ({
      activeStepIndex: null,
      isAutoDriving: false,
      fitBoundsNonce: s.fitBoundsNonce + 1,
    })),
  setIsAutoDriving: (isAutoDriving) => set({ isAutoDriving }),
  setAutoRotateCamera: (autoRotateCamera) =>
    set((s) => ({ autoRotateCamera, fitBoundsNonce: s.fitBoundsNonce + 1 })),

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
  setMapPickTarget: (mapPickTarget) => set({ mapPickTarget }),

  pickLocationFromMap: async (lat, lng) => {
    const target = get().mapPickTarget;
    if (!target) return;
    const coordLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    const immediate: PlaceSelection = { label: coordLabel, lat, lng, timezone_iana: null };
    if (target === 'origin') {
      set({ origin: immediate, mapPickTarget: null });
    } else {
      set({ destination: immediate, mapPickTarget: null });
    }
    try {
      const resolved = await reverseGeocodeCoords(lat, lng);
      const latest = target === 'origin' ? get().origin : get().destination;
      if (latest && latest.lat === lat && latest.lng === lng) {
        const place: PlaceSelection = {
          label: resolved.label,
          lat: resolved.lat,
          lng: resolved.lng,
          timezone_iana: resolved.timezone_iana,
        };
        if (target === 'origin') set({ origin: place });
        else set({ destination: place });
      }
    } catch {
      // keep clean coordinate selection if reverse geocoding is offline
    }
  },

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

  resetTrip: () => {
    if (typeof window !== 'undefined' && window.location.pathname.startsWith('/dashboard')) {
      window.history.replaceState(null, '', '/dashboard');
    }
    set({
      origin: null,
      destination: null,
      analysis: null,
      error: null,
      selectedRouteId: null,
      selectedCheckpointIndex: null,
      mapPickTarget: null,
      hasUrlHydratedTrip: false,
      departureMode: 'live',
      bottomDeckTab: 'heatmap',
      sidebarTab: 'routes',
      activeStepIndex: null,
      isAutoDriving: false,
    });
  },

  loadRecentTrip: async (item: RecentTripItem) => {
    set({
      origin: item.origin,
      destination: item.destination,
      loadWeightLbs: item.loadWeightLbs,
      intervalMiles: item.intervalMiles,
      departureMode: 'live',
    });
    await get().runAnalysis();
  },

  runAnalysis: async (departureIsoOverride?: string, forceRefresh = false) => {
    const {
      origin,
      destination,
      departureMode,
      departureLocal,
      loadWeightLbs,
      intervalMiles,
      recentTrips,
    } = get();
    if (!origin || !destination) {
      set({ error: { code: 'VALIDATION_ERROR', message: 'Select valid origin and destination.' } });
      return;
    }

    activeController?.abort();
    activeController = new AbortController();
    set({ isLoading: true, error: null, isPlaying: false });

    const depPayload = departureIsoOverride ?? (departureMode === 'live' ? 'now' : departureLocal);

    try {
      const result = await analyzeTripRoutes(
        {
          origin: { label: origin.label, lat: origin.lat, lng: origin.lng },
          destination: { label: destination.label, lat: destination.lat, lng: destination.lng },
          departure_utc: depPayload,
          load_weight_lbs: loadWeightLbs,
          interval_miles: intervalMiles,
          heatmap_width: 192,
          heatmap_height: 128,
          force_refresh: forceRefresh,
        },
        activeController.signal
      );

      syncUrlWithTrip(
        origin,
        destination,
        loadWeightLbs,
        intervalMiles,
        departureMode,
        departureLocal
      );

      const newEntry: RecentTripItem = {
        id: `${origin.lat.toFixed(3)},${origin.lng.toFixed(3)}->${destination.lat.toFixed(3)},${destination.lng.toFixed(3)}`,
        origin: {
          ...origin,
          timezone_iana: result.departure_timezone ?? origin.timezone_iana,
        },
        destination,
        loadWeightLbs,
        intervalMiles,
        updatedAt: Date.now(),
      };
      const nextRecent = [newEntry, ...recentTrips.filter((t) => t.id !== newEntry.id)].slice(0, 5);
      saveRecentTrips(nextRecent);

      set({
        analysis: result,
        isLoading: false,
        hasUrlHydratedTrip: false,
        selectedRouteId: result.recommended_route_id,
        selectedCheckpointIndex: null,
        activeStepIndex: null,
        isAutoDriving: false,
        sliderHour: 0,
        recentTrips: nextRecent,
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

  refreshLiveAnalysis: async () => {
    await get().runAnalysis(undefined, true);
  },

  applyGoldenPreset: async (preset: GoldenPreset) => {
    const nextHourLocal = getNextRoundedHourLocalValue();
    set({
      origin: preset.origin,
      destination: preset.destination,
      loadWeightLbs: preset.loadWeightLbs,
      intervalMiles: preset.intervalMiles,
      departureMode: 'live',
      departureLocal: nextHourLocal,
    });
    await get().runAnalysis('now');
  },

  applyDepartureAdvisory: async () => {
    const advisory = get().analysis?.departure_advisory;
    const originTz = get().analysis?.departure_timezone;
    if (!advisory) return;
    const localVal = formatUtcForDatetimeLocal(advisory.suggested_departure_utc, originTz);
    set({ departureMode: 'scheduled', departureLocal: localVal });
    await get().runAnalysis(advisory.suggested_departure_utc);
  },
}));
