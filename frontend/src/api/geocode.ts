import { apiFetchJson } from './client';
import type { GeocodeSuggestResponse, GeocodeSuggestion } from './types';

export async function fetchGeocodeSuggestions(
  query: string,
  limit = 5,
  signal?: AbortSignal
): Promise<GeocodeSuggestion[]> {
  const params = new URLSearchParams({
    q: query,
    limit: String(limit),
  });
  const res = await apiFetchJson<GeocodeSuggestResponse>(
    `/api/v1/geocode/suggest/?${params.toString()}`,
    { method: 'GET', signal, timeoutMs: 18_000, retryTransient: true }
  );
  return res.suggestions;
}

export async function reverseGeocodeCoords(
  lat: number,
  lng: number,
  signal?: AbortSignal
): Promise<GeocodeSuggestion> {
  const params = new URLSearchParams({
    lat: lat.toFixed(5),
    lng: lng.toFixed(5),
  });
  return apiFetchJson<GeocodeSuggestion>(`/api/v1/geocode/reverse/?${params.toString()}`, {
    method: 'GET',
    signal,
    timeoutMs: 15_000,
    retryTransient: true,
  });
}
