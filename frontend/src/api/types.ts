import type { components } from './schema.d';

export type GeocodeSuggestion = components['schemas']['GeocodeSuggestionSchema'];
export type GeocodeSuggestResponse = components['schemas']['GeocodeSuggestResponseSchema'];
export type TripAnalyzeRequest = components['schemas']['TripAnalyzeRequestSchema'];
export type TripAnalyzeResponse = components['schemas']['TripAnalyzeResponseSchema'];
export type RouteOption = components['schemas']['RouteOptionSchema'];
export type Checkpoint = components['schemas']['CheckpointSchema'];
export type TriggeredRule = components['schemas']['TriggeredRuleSchema'];
export type HeatmapPayload = components['schemas']['HeatmapPayloadSchema'];
export type DepartureAdvisory = components['schemas']['DepartureAdvisorySchema'];
export type WeatherAlert = components['schemas']['WeatherAlertSchema'];
export type NavigationStep = components['schemas']['NavigationStepSchema'];
export type RiskLevelCode = Checkpoint['final_risk'];
export type SamplingInterval = TripAnalyzeRequest['interval_miles'];

export type HeatmapMetric = 'risk' | 'wind' | 'rain' | 'snow';
export type ThemePreference = 'system' | 'light' | 'dark';
export type ResolvedTheme = 'light' | 'dark';
export type BasemapStyle = 'liberty' | 'positron' | 'satellite' | 'dark';
export type MapProjectionMode = 'globe' | 'mercator';
export type DepartureMode = 'live' | 'scheduled';
export type MapPickTarget = 'origin' | 'destination' | null;

export interface PlaceSelection {
  label: string;
  lat: number;
  lng: number;
  timezone_iana?: string | null;
}

export interface RecentTripItem {
  id: string;
  origin: PlaceSelection;
  destination: PlaceSelection;
  loadWeightLbs: number;
  intervalMiles: SamplingInterval;
  updatedAt: number;
}

export class ApiClientError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryAfterSeconds: number | null;

  constructor(
    code: string,
    message: string,
    status: number,
    retryAfterSeconds: number | null = null
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
