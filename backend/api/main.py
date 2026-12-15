"""Django Ninja root API configuration and standardized error envelope handlers."""

from __future__ import annotations

import uuid
from typing import Any

from django.conf import settings
from django.http import HttpRequest, HttpResponse
from domain.models import DomainValidationError
from ninja import NinjaAPI
from ninja.errors import ValidationError as NinjaValidationError
from providers.base import ProviderError

from api.rate_limit import RateLimitExceededError
from api.routes.geocode import router as geocode_router
from api.routes.health import router as health_router
from api.routes.trips import router as trips_router

api = NinjaAPI(
    title="Spotter Weather-Aware Truck Routing API",
    version="1.0.0",
    docs_url="/docs" if settings.ENABLE_API_DOCS else None,
)

api.add_router("", health_router)
api.add_router("", geocode_router)
api.add_router("", trips_router)


def _error_payload(
    code: str,
    message: str,
    details: dict[str, Any] | None = None,
    retry_after_seconds: int | None = None,
) -> dict[str, Any]:
    return {
        "error": {
            "code": code,
            "message": message,
            "details": details or {},
            "retry_after_seconds": retry_after_seconds,
            "request_id": f"err_{uuid.uuid4().hex[:8]}",
        }
    }


@api.exception_handler(DomainValidationError)
def handle_domain_validation(request: HttpRequest, exc: DomainValidationError) -> HttpResponse:
    return api.create_response(
        request, _error_payload(exc.code, exc.message, exc.details), status=422
    )


@api.exception_handler(NinjaValidationError)
def handle_ninja_validation(request: HttpRequest, exc: NinjaValidationError) -> HttpResponse:
    return api.create_response(
        request,
        _error_payload(
            "VALIDATION_ERROR",
            "Request validation failed.",
            {"errors": exc.errors},
        ),
        status=422,
    )


@api.exception_handler(ProviderError)
def handle_provider_error(request: HttpRequest, exc: ProviderError) -> HttpResponse:
    return api.create_response(
        request,
        _error_payload(exc.code, exc.message, exc.details),
        status=exc.status_code,
    )


@api.exception_handler(RateLimitExceededError)
def handle_rate_limit(request: HttpRequest, exc: RateLimitExceededError) -> HttpResponse:
    response = api.create_response(
        request,
        _error_payload(
            "RATE_LIMIT_EXCEEDED",
            "Too many requests. Please wait before retrying.",
            retry_after_seconds=exc.retry_after_seconds,
        ),
        status=429,
    )
    response["Retry-After"] = str(exc.retry_after_seconds)
    return response
