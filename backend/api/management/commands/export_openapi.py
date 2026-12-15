"""Export Django Ninja OpenAPI 3.1 schema to JSON for TypeScript type generation."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from django.core.management.base import BaseCommand, CommandParser

from api.main import api


class Command(BaseCommand):
    """Write deterministic OpenAPI JSON schema."""

    help = "Export Django Ninja OpenAPI schema JSON."

    def add_arguments(self, parser: CommandParser) -> None:
        parser.add_argument(
            "--output",
            default="openapi.json",
            help="Target JSON file path (default: openapi.json).",
        )

    def handle(self, *args: Any, **options: Any) -> None:
        _ = args
        schema = api.get_openapi_schema()
        out_path = Path(str(options["output"]))
        out_path.write_text(json.dumps(schema, indent=2, sort_keys=True) + "\n", encoding="utf-8")
        self.stdout.write(self.style.SUCCESS(f"Exported OpenAPI schema to {out_path}"))
