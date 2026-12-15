"""Provider protocols, normalized DTOs, and domain-mapped upstream exceptions."""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Protocol

from domain.models import HourlyWeatherSeries, RawRouteData, RouteSource


@dataclass(frozen=True)
class GeocodingSuggestion:
    """Normalized US place suggestion returned by geocoding providers."""

    label: str
    city: str
    state: str
    state_code: str
    lat: float
    lng: float
    timezone_iana: str | None = None


class ProviderError(RuntimeError):
    """Structured error raised by upstream provider adapters."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 502,
        details: dict[str, object] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or {}


class GeocodingProvider(Protocol):
    """Protocol for place autocomplete adapters."""

    name: str

    async def suggest(self, query: str, limit: int = 5) -> list[GeocodingSuggestion]: ...


class RoutingProvider(Protocol):
    """Protocol for truck/highway routing adapters."""

    name: str

    async def calculate_routes(
        self,
        origin_lat: float,
        origin_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        load_weight_lbs: float,
    ) -> list[RawRouteData]: ...

    async def calculate_via_route(
        self,
        origin_lat: float,
        origin_lng: float,
        via_lat: float,
        via_lng: float,
        dest_lat: float,
        dest_lng: float,
        departure_utc: datetime,
        load_weight_lbs: float,
        source: RouteSource,
    ) -> RawRouteData | None: ...


class WeatherProvider(Protocol):
    """Protocol for hourly multi-coordinate weather forecast adapters."""

    name: str

    async def fetch_hourly_batch(
        self,
        coords: list[tuple[float, float]],
        forecast_days: int,
        past_days: int = 1,
    ) -> list[HourlyWeatherSeries]: ...
