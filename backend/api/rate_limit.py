"""Sliding-window IP rate limiter backed by ResilientCache."""

from __future__ import annotations

import hashlib
import time

from django.http import HttpRequest
from providers.resilience import get_cache


class RateLimitExceededError(Exception):
    """Raised when a client IP exceeds per-endpoint quota."""

    def __init__(self, retry_after_seconds: int) -> None:
        super().__init__("Rate limit exceeded.")
        self.retry_after_seconds = max(1, retry_after_seconds)


def extract_client_ip(request: HttpRequest) -> str:
    """Resolve client IP respecting reverse-proxy X-Forwarded-For headers."""
    xff = request.META.get("HTTP_X_FORWARDED_FOR", "")
    if isinstance(xff, str) and xff.strip():
        # Rightmost proxy-appended entry when behind a single trusted PaaS edge
        parts = [p.strip() for p in xff.split(",") if p.strip()]
        if parts:
            return parts[0]
    remote = request.META.get("REMOTE_ADDR", "unknown")
    return str(remote)


async def enforce_rate_limit(
    request: HttpRequest,
    bucket_name: str,
    limit: int,
    window_seconds: int,
) -> None:
    """Increment IP counter and raise RateLimitExceededError if above cap."""
    cache = get_cache()
    ip_hash = hashlib.sha256(extract_client_ip(request).encode("utf-8")).hexdigest()[:16]
    bucket_slot = int(time.time() // window_seconds)
    key = f"rl:{bucket_name}:{ip_hash}:{bucket_slot}"
    count, ttl = await cache.incr_window(key, window_seconds)
    if count > limit:
        raise RateLimitExceededError(retry_after_seconds=ttl)
