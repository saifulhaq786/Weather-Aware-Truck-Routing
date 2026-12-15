"""Root URL configuration."""

from api.main import api
from django.urls import path

urlpatterns = [
    path("api/v1/", api.urls),
]
