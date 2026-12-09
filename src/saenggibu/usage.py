from __future__ import annotations

import json
import threading
from datetime import datetime, timezone

from .config import DATA_DIR, ensure_data_dirs

USAGE_PATH = DATA_DIR / "usage.json"


def _month_key() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m")


def _safe_generations(value: object) -> int:
    try:
        return max(0, int(value))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0


def load_usage() -> dict:
    from . import datastore

    ensure_data_dirs()
    if not datastore.exists(USAGE_PATH):
        return {"month": _month_key(), "generations": 0}
    try:
        from .secure_io import load_secure_json

        data = load_secure_json(USAGE_PATH)
    except (OSError, ValueError, TypeError, RuntimeError, json.JSONDecodeError):
        return {"month": _month_key(), "generations": 0}
    if not isinstance(data, dict) or data.get("__enc"):
        return {"month": _month_key(), "generations": 0}
    if data.get("month") != _month_key():
        return {"month": _month_key(), "generations": 0}
    return {"month": _month_key(), "generations": _safe_generations(data.get("generations", 0))}


def usage_summary() -> dict:
    """작성 한도는 없다. 이번 달 작성 건수만 알려 준다."""
    return {"month": _month_key(), "generations_used": load_usage()["generations"]}


_record_lock = threading.Lock()


def record_generation(count: int = 1) -> dict:
    from .secure_io import save_secure_json

    with _record_lock:
        data = load_usage()
        data["generations"] = _safe_generations(data.get("generations", 0)) + count
        save_secure_json(USAGE_PATH, data)
    return usage_summary()
