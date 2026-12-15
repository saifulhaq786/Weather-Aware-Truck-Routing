"""Offline coordinate-to-IANA timezone lookup and DST-safe departure parsing."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from timezonefinder import TimezoneFinder

from domain.models import DomainValidationError

PAST_GRACE_MINUTES = 360
SOFT_PAST_WARNING_MINUTES = 15
MAX_FUTURE_DEPARTURE_DAYS = 14


@lru_cache(maxsize=1)
def _get_timezone_finder() -> TimezoneFinder:
    """Lazily initialize memory-mapped TimezoneFinder (<15 MB RSS)."""
    return TimezoneFinder(in_memory=False)


def resolve_timezone(lat: float, lng: float) -> ZoneInfo:
    """Resolve IANA ZoneInfo for a coordinate with coastal/bridge and GMT-offset fallbacks."""
    tf = _get_timezone_finder()
    tz_name = tf.timezone_at(lng=lng, lat=lat) or tf.certain_timezone_at(lng=lng, lat=lat)

    if not tz_name:
        for delta in (0.25, 0.5, 1.0):
            for dlat, dlng in (
                (delta, 0.0),
                (-delta, 0.0),
                (0.0, delta),
                (0.0, -delta),
            ):
                probe_lat = max(-89.9, min(89.9, lat + dlat))
                probe_lng = max(-180.0, min(180.0, lng + dlng))
                tz_name = tf.timezone_at(lng=probe_lng, lat=probe_lat)
                if tz_name:
                    break
            if tz_name:
                break

    if tz_name:
        return ZoneInfo(tz_name)

    # POSIX Etc/GMT signs are inverted relative to ISO offsets (e.g., UTC-7 => Etc/GMT+7).
    hours_east = max(-12, min(14, round(lng / 15.0)))
    if hours_east == 0:
        return ZoneInfo("UTC")
    posix_offset = -hours_east
    sign = "+" if posix_offset > 0 else "-"
    return ZoneInfo(f"Etc/GMT{sign}{abs(posix_offset)}")


def _resolve_naive_local_dt(naive_dt: datetime, origin_tz: ZoneInfo) -> tuple[datetime, list[str]]:
    """Convert naive wall-clock time in origin_tz to UTC-convertible aware datetime."""
    warnings: list[str] = []
    dt0 = naive_dt.replace(tzinfo=origin_tz, fold=0)
    dt1 = naive_dt.replace(tzinfo=origin_tz, fold=1)

    roundtrip = dt0.astimezone(UTC).astimezone(origin_tz)
    if roundtrip.replace(tzinfo=None) != naive_dt:
        # Nonexistent spring-forward gap hour: advance by transition delta to valid wall time.
        before_utc = (naive_dt - timedelta(hours=1)).replace(tzinfo=origin_tz).astimezone(UTC)
        after_utc = (naive_dt + timedelta(hours=1)).replace(tzinfo=origin_tz).astimezone(UTC)
        before_off = before_utc.astimezone(origin_tz).utcoffset() or timedelta(0)
        after_off = after_utc.astimezone(origin_tz).utcoffset() or timedelta(0)
        gap_delta = after_off - before_off
        if gap_delta <= timedelta(0):
            gap_delta = timedelta(hours=1)
        resolved = (naive_dt + gap_delta).replace(tzinfo=origin_tz, fold=1)
        # Re-verify roundtrip in case custom TZ has sub-hour offset shift.
        resolved = resolved.astimezone(UTC).astimezone(origin_tz)
        warnings.append(
            "Departure time fell inside a DST spring-forward gap; adjusted forward to valid local time."
        )
        return resolved, warnings

    if dt0.utcoffset() != dt1.utcoffset():
        warnings.append(
            "Departure time fell inside a DST fall-back repeated hour; resolved to the first occurrence."
        )

    return dt0, warnings


def parse_departure_datetime(
    raw_value: str | datetime | None,
    origin_lat: float,
    origin_lng: float,
    now_utc: datetime | None = None,
    past_grace_minutes: int = PAST_GRACE_MINUTES,
    max_future_days: int = MAX_FUTURE_DEPARTURE_DAYS,
) -> tuple[datetime, str, str, list[str]]:
    """Parse, DST-normalize, and validate a departure timestamp.

    Returns (departure_utc, departure_local_iso, origin_timezone_iana, warnings).
    """
    current_utc = (now_utc or datetime.now(UTC)).astimezone(UTC)
    origin_tz = resolve_timezone(origin_lat, origin_lng)
    warnings: list[str] = []

    if raw_value is None or (
        isinstance(raw_value, str) and raw_value.strip().lower() in {"", "now"}
    ):
        dep_utc = current_utc
    else:
        if isinstance(raw_value, datetime):
            parsed = raw_value
        else:
            normalized = raw_value.strip()
            if normalized.endswith(("Z", "z")):
                normalized = normalized[:-1] + "+00:00"
            try:
                parsed = datetime.fromisoformat(normalized)
            except ValueError as exc:
                raise DomainValidationError(
                    code="VALIDATION_ERROR",
                    message=f"Invalid departure timestamp format: {raw_value!r}.",
                ) from exc

        if parsed.tzinfo is None:
            aware_local, tz_warnings = _resolve_naive_local_dt(parsed, origin_tz)
            warnings.extend(tz_warnings)
            dep_utc = aware_local.astimezone(UTC)
        else:
            dep_utc = parsed.astimezone(UTC)

    earliest_allowed = current_utc - timedelta(minutes=past_grace_minutes)
    if dep_utc < earliest_allowed:
        raise DomainValidationError(
            code="DEPARTURE_IN_PAST",
            message=(
                f"Departure time cannot be more than {past_grace_minutes // 60} hours in the past."
            ),
        )

    latest_allowed = current_utc + timedelta(days=max_future_days)
    if dep_utc > latest_allowed:
        raise DomainValidationError(
            code="FORECAST_HORIZON_EXCEEDED",
            message=(
                f"Departure time cannot be more than {max_future_days} days in the future "
                "to keep checkpoints inside the 16-day forecast horizon."
            ),
        )

    if dep_utc < current_utc - timedelta(minutes=SOFT_PAST_WARNING_MINUTES):
        warnings.append(
            "Departure time is in the recent past; historical forecast hours are used for early checkpoints."
        )

    dep_local = dep_utc.astimezone(origin_tz)
    return dep_utc, dep_local.isoformat(), origin_tz.key, warnings


def format_checkpoint_eta(eta_utc: datetime, lat: float, lng: float) -> tuple[str, str, str]:
    """Format checkpoint ETA in its local IANA timezone."""
    tz = resolve_timezone(lat, lng)
    local_dt = eta_utc.astimezone(tz)
    abbr = local_dt.tzname() or tz.key
    return local_dt.isoformat(), tz.key, abbr
