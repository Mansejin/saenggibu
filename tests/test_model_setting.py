from __future__ import annotations

import pytest

from src.saenggibu import model_setting as ms
from src.saenggibu.config import get_gemini_model_pro


@pytest.fixture(autouse=True)
def _isolated(tmp_path, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(ms, "SETTING_PATH", tmp_path / "settings" / "model.json")
    monkeypatch.delenv("KV_REST_API_URL", raising=False)
    monkeypatch.delenv("UPSTASH_REDIS_REST_URL", raising=False)
    ms.clear_cache()
    yield
    ms.clear_cache()


def test_env_model_when_nothing_selected(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SGB_MODEL", "gemini-4-argon")
    assert ms.get_selected_model() is None
    assert get_gemini_model_pro() == "gemini-4-argon"


def test_selected_model_wins_over_env(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SGB_MODEL", "gemini-4-argon")
    ms.set_selected_model("claude-sonnet-5-5")
    ms.clear_cache()
    assert get_gemini_model_pro() == "claude-sonnet-5-5"


def test_rejects_unknown_model():
    with pytest.raises(ValueError):
        ms.set_selected_model("gpt-6.2-sol")
