from __future__ import annotations

import json
from pathlib import Path

import pytest

from src.saenggibu import usage as usage_mod


def test_usage_summary_has_no_limit(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(usage_mod, "USAGE_PATH", tmp_path / "usage.json")
    summary = usage_mod.usage_summary()
    assert summary["generations_used"] == 0
    assert "generations_limit" not in summary


def test_load_usage_corrupt_json(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    usage_path = tmp_path / "usage.json"
    usage_path.write_text("{not-json", encoding="utf-8")
    monkeypatch.setattr(usage_mod, "USAGE_PATH", usage_path)
    data = usage_mod.load_usage()
    assert data["generations"] == 0


def test_load_usage_encrypted_without_decrypt(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    usage_path = tmp_path / "usage.json"
    usage_path.write_text(json.dumps({"__enc": "v1", "payload": "abc"}), encoding="utf-8")
    monkeypatch.setattr(usage_mod, "USAGE_PATH", usage_path)
    data = usage_mod.load_usage()
    assert data["generations"] == 0
