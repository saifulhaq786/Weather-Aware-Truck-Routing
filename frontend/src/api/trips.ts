import { apiFetchJson, buildApiUrl } from './client';
import type { TripAnalyzeRequest, TripAnalyzeResponse } from './types';

export async function analyzeTripRoutes(
  payload: TripAnalyzeRequest,
  signal?: AbortSignal
): Promise<TripAnalyzeResponse> {
  return apiFetchJson<TripAnalyzeResponse>('/api/v1/trips/analyze/', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
    timeoutMs: 60_000,
    retryTransient: true,
  });
}

export function pingHealthWarmup(): void {
  void fetch(buildApiUrl('/api/v1/health/'), { method: 'GET', keepalive: true }).catch(() => {
    // Non-blocking warm-up ping on mount for Render free-tier wake-up
  });
}
