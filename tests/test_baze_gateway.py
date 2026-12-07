from __future__ import annotations

from unittest.mock import patch

import pytest

from src.saenggibu import baze_gateway as bg


@pytest.fixture(autouse=True)
def _key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("BAZE_API_KEY", "test-key")
    monkeypatch.delenv("BAZE_BASE_URL", raising=False)


def test_missing_key(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("BAZE_API_KEY")
    with pytest.raises(RuntimeError, match="BAZE_API_KEY"):
        bg.generate(model="gpt-6.1-sol", system="s", user="u", temperature=0.4)


def test_model_family():
    assert bg.model_family("gemini-3.1-pro-preview") == "gemini"
    assert bg.model_family("claude-opus-5-5") == "claude"
    assert bg.model_family("gpt-6.1-sol") == "openai"
    assert bg.model_family("solar-pro4") == "openai"


def test_gemini_route_and_parse():
    reply = {
        "candidates": [{"content": {"parts": [{"text": "생각", "thought": True}, {"text": " 본문 "}]}}],
        "usageMetadata": {"promptTokenCount": 10, "candidatesTokenCount": 5, "totalTokenCount": 20, "thoughtsTokenCount": 5},
    }
    with patch.object(bg, "_post", return_value=reply) as post:
        result = bg.generate(model="gemini-4-argon", system="sys", user="usr", temperature=0.3)
    url, headers, payload = post.call_args.args
    assert url == f"{bg.DEFAULT_BASE_URL}/gemini/v1beta/models/gemini-4-argon:generateContent"
    assert headers["x-goog-api-key"] == "test-key"
    assert payload["systemInstruction"]["parts"][0]["text"] == "sys"
    assert payload["generationConfig"]["temperature"] == 0.3
    assert result.text == "본문"
    assert result.thoughts_tokens == 5


def test_claude_route_and_parse():
    reply = {"content": [{"type": "text", "text": "본문"}], "usage": {"input_tokens": 7, "output_tokens": 3}}
    with patch.object(bg, "_post", return_value=reply) as post:
        result = bg.generate(model="claude-sonnet-5-5", system="sys", user="usr", temperature=0.4)
    url, headers, payload = post.call_args.args
    assert url.endswith("/claude/v1/messages")
    assert headers["anthropic-version"] == bg.ANTHROPIC_VERSION
    assert payload["system"] == "sys"
    assert "temperature" not in payload
    assert result.text == "본문"
    assert result.total_tokens == 10


def test_openai_route_and_parse():
    reply = {
        "choices": [{"message": {"content": " 본문 "}}],
        "usage": {"prompt_tokens": 4, "completion_tokens": 6, "total_tokens": 10, "completion_tokens_details": {"reasoning_tokens": 2}},
    }
    with patch.object(bg, "_post", return_value=reply) as post:
        result = bg.generate(model="gpt-6.1-sol", system="sys", user="usr", temperature=0.4)
    url, headers, payload = post.call_args.args
    assert url == f"{bg.DEFAULT_BASE_URL}/chat/completions"
    assert headers["Authorization"] == "Bearer test-key"
    assert "temperature" not in payload
    assert payload["messages"][0] == {"role": "system", "content": "sys"}
    assert result.text == "본문"
    assert result.thoughts_tokens == 2


def test_http_error_keeps_status_for_retry_classification():
    from src.saenggibu.gemini_client import _ErrorKind, _classify_error

    assert _classify_error(bg.GatewayError(429, "slow down")) is _ErrorKind.RATE_LIMIT
    assert _classify_error(bg.GatewayError(503, "busy")) is _ErrorKind.TRANSIENT


def test_credit_status_excludes_spent_grant():
    class _Resp:
        status_code = 200

        @staticmethod
        def json():
            return {
                "monthly_allocated": {"quota": 50000.0, "used": 528.71, "remaining": 49471.29, "renewal_date": "2027-01-01T00:00:00+09:00"},
                "purchased": {"quota": 0, "used": 0, "remaining": 0},
                "org_granted": {"quota": 11800.0, "used": 11800.0, "remaining": 0.0},
                "total": {"quota": 61800.0, "used": 12328.71, "remaining": 49471.29},
            }

    class _Client:
        @staticmethod
        def get(url, headers, timeout):
            assert url.endswith("/credits")
            return _Resp()

    with patch.object(bg, "_http", return_value=_Client()):
        status = bg.credit_status()
    assert status["remaining"] == 49471.29
    assert status["quota"] == 50000.0
    assert status["renewal_date"].startswith("2027-01-01")


def test_credit_status_none_without_key(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("BAZE_API_KEY")
    assert bg.credit_status() is None
