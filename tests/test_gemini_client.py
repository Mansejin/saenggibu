from __future__ import annotations

from unittest.mock import MagicMock, patch

import pytest

from src.saenggibu import gemini_client as gc
from src.saenggibu.baze_gateway import GatewayResult

GENERATE = "src.saenggibu.gemini_client.baze_gateway.generate"


def test_classify_rate_limit():
    assert gc._classify_error(RuntimeError("429 RESOURCE_EXHAUSTED")) is gc._ErrorKind.RATE_LIMIT
    assert gc._classify_error(RuntimeError("requests per minute")) is gc._ErrorKind.RATE_LIMIT


def test_classify_transient():
    assert gc._classify_error(RuntimeError("503 UNAVAILABLE high demand")) is gc._ErrorKind.TRANSIENT


def test_classify_fatal():
    assert gc._classify_error(ValueError("bad input")) is gc._ErrorKind.FATAL


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_generate_text_records_usage(mock_throttle: MagicMock, mock_generate: MagicMock):
    gc.clear_usage_log()
    mock_generate.return_value = GatewayResult(text="ok", prompt_tokens=120, output_tokens=45, total_tokens=165)

    text = gc.generate_text(system="s", user="u", tier="pro")
    assert text == "ok"
    summary = gc.summarize_usage_log()
    assert summary["totals"]["calls"] == 1
    assert summary["totals"]["prompt_tokens"] == 120
    assert summary["totals"]["output_tokens"] == 45
    assert summary["totals"]["total_tokens"] == 165


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_generate_text_default_model(mock_throttle: MagicMock, mock_generate: MagicMock, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("SGB_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_MODEL_PRO", raising=False)
    monkeypatch.setenv("GEMINI_MODEL", "pro-default")
    mock_generate.return_value = GatewayResult(text="ok")

    assert gc.generate_text(system="s", user="u") == "ok"
    assert mock_generate.call_args.kwargs["model"] == "pro-default"


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_sgb_model_wins(mock_throttle: MagicMock, mock_generate: MagicMock, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SGB_MODEL", "gpt-6.1-sol")
    monkeypatch.setenv("GEMINI_MODEL_PRO", "pro-test")
    mock_generate.return_value = GatewayResult(text="ok")

    gc.generate_text(system="s", user="u", tier="pro")
    assert mock_generate.call_args.kwargs["model"] == "gpt-6.1-sol"


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_refine_style_guide(mock_throttle: MagicMock, mock_generate: MagicMock, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("SGB_MODEL", raising=False)
    monkeypatch.setenv("GEMINI_MODEL_PRO", "pro-style")
    mock_generate.return_value = GatewayResult(text="guide")

    assert gc.refine_style_guide({}, "draft") == "guide"
    assert mock_generate.call_args.kwargs["model"] == "pro-style"


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_empty_response_fails(mock_throttle: MagicMock, mock_generate: MagicMock):
    mock_generate.return_value = GatewayResult(text="")
    with pytest.raises(RuntimeError):
        gc.generate_text(system="s", user="u")


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_no_retry_on_rate_limit(mock_throttle: MagicMock, mock_generate: MagicMock, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("GEMINI_MAX_RETRIES", "2")
    mock_generate.side_effect = RuntimeError("429 RESOURCE_EXHAUSTED rate limit")

    with pytest.raises(RuntimeError, match="분당|일시"):
        gc.generate_text(system="s", user="u")
    assert mock_generate.call_count == 1


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
@patch("src.saenggibu.gemini_client.time.sleep")
def test_retry_only_transient_when_configured(
    mock_sleep: MagicMock,
    mock_throttle: MagicMock,
    mock_generate: MagicMock,
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setenv("GEMINI_MAX_RETRIES", "1")
    mock_generate.side_effect = [RuntimeError("503 UNAVAILABLE high demand"), GatewayResult(text="ok")]

    assert gc.generate_text(system="s", user="u") == "ok"
    assert mock_generate.call_count == 2
    mock_sleep.assert_called_once()


@patch(GENERATE)
@patch("src.saenggibu.gemini_client._throttle")
def test_default_no_retry_on_transient(mock_throttle: MagicMock, mock_generate: MagicMock, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("GEMINI_MAX_RETRIES", raising=False)
    mock_generate.side_effect = RuntimeError("503 UNAVAILABLE")

    with pytest.raises(RuntimeError):
        gc.generate_text(system="s", user="u")
    assert mock_generate.call_count == 1
