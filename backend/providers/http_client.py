"""Shared async httpx client pool and transient retry helper."""

from __future__ import annotations

import asyncio
import random
from collections.abc import Awaitable, Callable

import httpx

_client: httpx.AsyncClient | None = None


def get_http_client() -> httpx.AsyncClient:
    """Return a shared HTTP/2-capable AsyncClient with bounded keep-alive connections."""
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(
            http2=True,
            follow_redirects=True,
            timeout=httpx.Timeout(connect=3.0, read=10.0, write=5.0, pool=5.0),
            limits=httpx.Limits(max_keepalive_connections=20, max_connections=60),
        )
    return _client


async def aclose_http_client() -> None:
    """Close shared httpx client cleanly on shutdown or test teardown."""
    global _client
    if _client is not None and not _client.is_closed:
        await _client.aclose()
    _client = None


async def with_transient_retry[T](
    operation: Callable[[], Awaitable[T]],
    max_retries: int = 1,
) -> T:
    """Retry once with small jitter on transient 502/503/504 or read/connect timeouts."""
    attempt = 0
    while True:
        try:
            return await operation()
        except httpx.HTTPStatusError as exc:
            if attempt >= max_retries or exc.response.status_code not in {502, 503, 504}:
                raise
        except (httpx.ConnectTimeout, httpx.ReadTimeout, httpx.ConnectError):
            if attempt >= max_retries:
                raise
        attempt += 1
        await asyncio.sleep(0.15 + random.uniform(0.0, 0.15))  # noqa: S311
