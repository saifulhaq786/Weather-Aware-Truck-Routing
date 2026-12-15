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
    { method: 'GET', signal, timeoutMs: 8_000 }
  );
  return res.suggestions;
}
