"""Resilient Redis + LocMemCache failover, sliding-window rate limiter, circuit breaker, and singleflight."""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from typing import Any, TypeVar

from cachetools import TTLCache
from django.conf import settings
from redis.asyncio import Redis
from redis.exceptions import RedisError

logger = logging.getLogger(__name__)
T = TypeVar("T")


def normalize_redis_url(raw: str) -> str:
    """Normalize pasted Redis URLs, handling quotes and Upstash redis-cli --tls snippets."""
    cleaned = raw.strip().strip('"').strip("'")
    if not cleaned:
        return ""
    if "redis://" in cleaned or "rediss://" in cleaned:
        tokens = cleaned.split()
        has_tls = "--tls" in tokens
        for token in tokens:
            if token.startswith(("redis://", "rediss://")):
                if has_tls and token.startswith("redis://"):
                    return "rediss://" + token[len("redis://") :]
                return token
    return cleaned


class ResilientCache:
    """Async Redis JSON cache with automatic in-memory fallback on Redis errors/timeouts."""

    def __init__(self, redis_url: str | None = None, max_local_items: int = 4096) -> None:
        raw_url = redis_url if redis_url is not None else settings.REDIS_URL
        self._redis_url = normalize_redis_url(raw_url)
        self._redis: Redis | None = None
        self._redis_disabled_until = 0.0
        # Store (expires_epoch, json_str) so varying per-key TTLs work accurately in local memory.
        self._local: TTLCache[str, tuple[float, str]] = TTLCache(
            maxsize=max_local_items, ttl=86400.0
        )
        self._local_counters: TTLCache[str, tuple[float, int]] = TTLCache(maxsize=8192, ttl=3600.0)

    def _get_redis(self) -> Redis | None:
        if not self._redis_url:
            return None
        if time.monotonic() < self._redis_disabled_until:
            return None
        if self._redis is None:
            try:
                self._redis = Redis.from_url(
                    self._redis_url,
                    decode_responses=True,
                    socket_timeout=1.5,
                    socket_connect_timeout=1.5,
                )
            except (RedisError, ValueError, OSError) as exc:
                logger.warning(
                    "Invalid REDIS_URL (%s); failing over permanently to LocMemCache.", exc
                )
                self._redis_url = ""
                self._mark_redis_down(exc)
                return None
        return self._redis

    def _mark_redis_down(self, exc: Exception) -> None:
        logger.warning("Redis unavailable (%s); failing over to LocMemCache for 15s.", exc)
        self._redis_disabled_until = time.monotonic() + 15.0

    def _local_get(self, key: str) -> Any | None:
        entry = self._local.get(key)
        if entry is None:
            return None
        expires_at, raw = entry
        if time.time() > expires_at:
            self._local.pop(key, None)
            return None
        return json.loads(raw)

    def _local_set(self, key: str, value: Any, ttl_seconds: int) -> None:
        raw = json.dumps(value)
        self._local[key] = (time.time() + ttl_seconds, raw)

    async def get_json(self, key: str) -> Any | None:
        """Fetch JSON-decoded entry from Redis or local cache."""
        client = self._get_redis()
        if client is not None:
            try:
                raw = await client.get(key)
                if raw is not None:
                    return json.loads(raw)
            except (RedisError, OSError, TimeoutError) as exc:
                self._mark_redis_down(exc)
        return self._local_get(key)

    async def set_json(self, key: str, value: Any, ttl_seconds: int) -> None:
        """Write JSON-encoded entry to both local fallback and Redis."""
        self._local_set(key, value, ttl_seconds)
        client = self._get_redis()
        if client is not None:
            try:
                await client.set(key, json.dumps(value), ex=ttl_seconds)
            except (RedisError, OSError, TimeoutError) as exc:
                self._mark_redis_down(exc)

    async def mget_json(self, keys: list[str]) -> dict[str, Any]:
        """Bulk-fetch keys from Redis with local cache fallback."""
        if not keys:
            return {}
        out: dict[str, Any] = {}
        client = self._get_redis()
        if client is not None:
            try:
                values = await client.mget(keys)
                for key, raw in zip(keys, values, strict=True):
                    if raw is not None:
                        out[key] = json.loads(raw)
                return out
            except (RedisError, OSError, TimeoutError) as exc:
                self._mark_redis_down(exc)

        for key in keys:
            val = self._local_get(key)
            if val is not None:
                out[key] = val
        return out

    async def mset_json(self, items: dict[str, Any], ttl_seconds: int) -> None:
        """Bulk-write JSON entries to both local cache and Redis pipeline in one round-trip."""
        if not items:
            return
        serialized_items: dict[str, str] = {}
        now = time.time()
        expires_at = now + ttl_seconds
        for key, value in items.items():
            raw = json.dumps(value)
            serialized_items[key] = raw
            self._local[key] = (expires_at, raw)

        client = self._get_redis()
        if client is not None:
            try:
                pipe = client.pipeline()
                for key, raw in serialized_items.items():
                    pipe.set(key, raw, ex=ttl_seconds)
                await pipe.execute()
            except (RedisError, OSError, TimeoutError) as exc:
                self._mark_redis_down(exc)

    async def incr_window(self, key: str, window_seconds: int) -> tuple[int, int]:
        """Increment a fixed-bucket counter returning (count, remaining_ttl_seconds)."""
        client = self._get_redis()
        if client is not None:
            try:
                pipe = client.pipeline()
                pipe.incr(key)
                pipe.ttl(key)
                count_val, ttl_val = await pipe.execute()
                if int(ttl_val) < 0:
                    await client.expire(key, window_seconds)
                    ttl_val = window_seconds
                return int(count_val), max(1, int(ttl_val))
            except (RedisError, OSError, TimeoutError) as exc:
                self._mark_redis_down(exc)

        now = time.time()
        current = self._local_counters.get(key)
        if current is None or now > current[0]:
            expires = now + window_seconds
            self._local_counters[key] = (expires, 1)
            return 1, window_seconds
        expires, count = current
        new_count = count + 1
        self._local_counters[key] = (expires, new_count)
        return new_count, max(1, int(expires - now))

    async def aclose(self) -> None:
        if self._redis is not None:
            await self._redis.aclose()
            self._redis = None


class CircuitBreaker:
    """Sliding-window failure circuit breaker per upstream provider."""

    def __init__(
        self,
        name: str,
        failure_threshold: int = 5,
        window_seconds: int = 30,
        cooldown_seconds: int = 60,
    ) -> None:
        self.name = name
        self.failure_threshold = failure_threshold
        self.window_seconds = window_seconds
        self.cooldown_seconds = cooldown_seconds
        self._failures: list[float] = []
        self._open_until = 0.0

    @property
    def state(self) -> str:
        now = time.monotonic()
        if now < self._open_until:
            return "open"
        if self._open_until > 0.0 and now >= self._open_until:
            return "half_open"
        return "closed"

    def allow_request(self) -> bool:
        return time.monotonic() >= self._open_until

    def record_success(self) -> None:
        self._failures.clear()
        self._open_until = 0.0

    def trip(self, cooldown_seconds: int | None = None) -> None:
        """Immediately open circuit breaker (e.g. on HTTP 429 daily quota exhaustion)."""
        dur = cooldown_seconds if cooldown_seconds is not None else self.cooldown_seconds
        self._open_until = time.monotonic() + dur
        logger.warning("Circuit breaker %s tripped immediately for %ds.", self.name, dur)

    def record_failure(self) -> None:
        now = time.monotonic()
        cutoff = now - self.window_seconds
        self._failures = [t for t in self._failures if t >= cutoff]
        self._failures.append(now)
        if len(self._failures) >= self.failure_threshold:
            self._open_until = now + self.cooldown_seconds
            logger.warning(
                "Circuit breaker %s opened for %ds after %d failures.",
                self.name,
                self.cooldown_seconds,
                len(self._failures),
            )


class SingleflightGroup:
    """Coalesce duplicate concurrent async operations for identical keys."""

    def __init__(self) -> None:
        self._locks: dict[str, asyncio.Lock] = {}

    async def do(self, key: str, fn: Callable[[], Awaitable[T]]) -> T:
        lock = self._locks.get(key)
        if lock is None:
            lock = asyncio.Lock()
            self._locks[key] = lock
        async with lock:
            return await fn()


_shared_cache: ResilientCache | None = None
_shared_singleflight = SingleflightGroup()


def get_cache() -> ResilientCache:
    global _shared_cache
    if _shared_cache is None:
        _shared_cache = ResilientCache()
    return _shared_cache


def get_singleflight() -> SingleflightGroup:
    return _shared_singleflight
