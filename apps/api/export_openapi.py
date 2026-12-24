"""Write the API schema for the web client. Needs no running server or database."""

import json
import os
from pathlib import Path

os.environ.update(APP_ENV="test", NEON_BRANCH="test")

from app.main import app  # noqa: E402  (settings must be chosen first)

TARGET = Path(__file__).resolve().parents[2] / "packages/api-client/openapi.json"
TARGET.write_text(json.dumps(app.openapi(), indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
print(f"Wrote {TARGET.name}")
