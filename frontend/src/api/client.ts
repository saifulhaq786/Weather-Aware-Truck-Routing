import { ApiClientError } from './types';

const API_BASE =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? '';

export function buildApiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

interface ErrorEnvelopeShape {
  error?: {
    code?: string;
    message?: string;
    retry_after_seconds?: number | null;
  };
}

export async function apiFetchJson<T>(
  path: string,
  options: RequestInit & { timeoutMs?: number; retryTransient?: boolean } = {}
): Promise<T> {
  const { timeoutMs = 25_000, retryTransient = false, signal: outerSignal, ...init } = options;

  const attemptFetch = async (): Promise<Response> => {
    const controller = new AbortController();
    const timer = window.setTimeout(
      () => controller.abort(new Error('Request timed out')),
      timeoutMs
    );

    const onOuterAbort = () => controller.abort(outerSignal?.reason);
    outerSignal?.addEventListener('abort', onOuterAbort, { once: true });

    try {
      return await fetch(buildApiUrl(path), {
        ...init,
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          ...(init.headers ?? {}),
        },
      });
    } finally {
      window.clearTimeout(timer);
      outerSignal?.removeEventListener('abort', onOuterAbort);
    }
  };

  let response: Response;
  try {
    response = await attemptFetch();
    if (retryTransient && (response.status === 502 || response.status === 503)) {
      await new Promise((r) => window.setTimeout(r, 650));
      response = await attemptFetch();
    }
  } catch (err) {
    if (outerSignal?.aborted) {
      throw err;
    }
    const msg =
      err instanceof Error && err.message.includes('timed out')
        ? 'Routing server took too long to respond. Please retry.'
        : 'Network error reaching routing backend.';
    throw new ApiClientError('NETWORK_ERROR', msg, 0);
  }

  if (!response.ok) {
    let code = `HTTP_${response.status}`;
    let message = `Request failed with status ${response.status}.`;
    let retryAfter: number | null = null;
    try {
      const errBody = (await response.json()) as ErrorEnvelopeShape;
      if (errBody?.error?.code) code = errBody.error.code;
      if (errBody?.error?.message) message = errBody.error.message;
      if (typeof errBody?.error?.retry_after_seconds === 'number') {
        retryAfter = errBody.error.retry_after_seconds;
      }
    } catch {
      // ignore non-JSON body
    }
    throw new ApiClientError(code, message, response.status, retryAfter);
  }

  return (await response.json()) as T;
}
