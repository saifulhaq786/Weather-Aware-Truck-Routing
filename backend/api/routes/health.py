"""Health & readiness endpoint."""

from __future__ import annotations

from django.http import HttpRequest
from ninja import Router

from api.schemas import HealthResponseSchema
from api.services.trip_orchestrator import get_health_status

router = Router(tags=["health"])


@router.get("/health/", response=HealthResponseSchema)
async def health_check(request: HttpRequest) -> dict[str, object]:
    """Liveness and dependency probe for PaaS monitors and frontend warm-up."""
    _ = request
    return await get_health_status()
