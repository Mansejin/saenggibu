"""관리 화면에서 고르는 전역 작성 모델 (서버 저장소에 보관)."""

from __future__ import annotations

import json
import time

from . import datastore
from .config import DATA_DIR

MODEL_CHOICES: dict[str, str] = {
    "claude-sonnet-5-5": "Claude Sonnet 5.5",
    "gemini-4-argon": "Gemini 4 Argon",
}
SETTING_PATH = DATA_DIR / "settings" / "model.json"
_CACHE_SEC = 30.0
_cache: tuple[float, str | None] = (0.0, None)


def get_selected_model() -> str | None:
    """저장된 모델. 없거나 읽지 못하면 None (환경변수 기본값을 쓴다)."""
    global _cache
    loaded_at, value = _cache
    if time.monotonic() - loaded_at < _CACHE_SEC:
        return value
    try:
        data = json.loads(datastore.read_text(SETTING_PATH))
        model = str(data.get("model") or "")
        value = model if model in MODEL_CHOICES else None
    except Exception:
        value = None
    _cache = (time.monotonic(), value)
    return value


def set_selected_model(model: str) -> str:
    global _cache
    if model not in MODEL_CHOICES:
        raise ValueError("지원하지 않는 모델입니다.")
    datastore.write_text(SETTING_PATH, json.dumps({"model": model}))
    _cache = (time.monotonic(), model)
    return model


def clear_cache() -> None:
    global _cache
    _cache = (0.0, None)
