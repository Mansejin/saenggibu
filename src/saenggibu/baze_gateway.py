"""BAZE API Gateway — 모델 계열별 네이티브 형식으로 한 번 호출한다.

| 계열 | 경로 |
|------|------|
| gemini-* | {base}/gemini/v1beta/models/{model}:generateContent |
| claude-* | {base}/claude/v1/messages |
| 그 밖 (gpt-*, solar-*, grok-* …) | {base}/chat/completions (OpenAI 호환) |
"""

from __future__ import annotations

import os
from dataclasses import dataclass
from functools import lru_cache

import httpx

DEFAULT_BASE_URL = "https://factchat.mindlogic-kr-api.com/v1/gateway"
ANTHROPIC_VERSION = "2023-06-01"
CLAUDE_MAX_TOKENS = 8192


@dataclass(frozen=True)
class GatewayResult:
    text: str
    prompt_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    thoughts_tokens: int = 0


class GatewayError(RuntimeError):
    """HTTP 상태 코드를 메시지에 담아 재시도 분류(429·503)가 그대로 동작하게 한다."""

    def __init__(self, status: int, body: str) -> None:
        super().__init__(f"BAZE {status}: {body[:500]}")
        self.status = status


def get_api_key() -> str:
    key = os.getenv("BAZE_API_KEY", "").strip()
    if not key:
        raise RuntimeError("BAZE_API_KEY가 설정되지 않았습니다. Vercel 환경변수에 등록하세요.")
    return key


def get_base_url() -> str:
    return (os.getenv("BAZE_BASE_URL", "").strip() or DEFAULT_BASE_URL).rstrip("/")


def model_family(model: str) -> str:
    name = model.lower()
    if name.startswith("gemini"):
        return "gemini"
    if name.startswith("claude"):
        return "claude"
    return "openai"


@lru_cache(maxsize=1)
def _http() -> httpx.Client:
    return httpx.Client(timeout=httpx.Timeout(180.0, connect=15.0))


def _headers(key: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {key}", "x-api-key": key, "Content-Type": "application/json"}


def _post(url: str, headers: dict[str, str], payload: dict) -> dict:
    response = _http().post(url, headers=headers, json=payload)
    if response.status_code >= 400:
        raise GatewayError(response.status_code, response.text)
    return response.json()


def generate(*, model: str, system: str, user: str, temperature: float) -> GatewayResult:
    key = get_api_key()
    base = get_base_url()
    headers = _headers(key)
    family = model_family(model)

    if family == "gemini":
        headers["x-goog-api-key"] = key
        data = _post(
            f"{base}/gemini/v1beta/models/{model}:generateContent",
            headers,
            {
                "systemInstruction": {"parts": [{"text": system}]},
                "contents": [{"role": "user", "parts": [{"text": user}]}],
                "generationConfig": {"temperature": temperature},
            },
        )
        return _parse_gemini(data)

    if family == "claude":
        headers["anthropic-version"] = ANTHROPIC_VERSION
        data = _post(
            f"{base}/claude/v1/messages",
            headers,
            {
                "model": model,
                "max_tokens": CLAUDE_MAX_TOKENS,
                "system": system,
                "messages": [{"role": "user", "content": user}],
                # 최신 Claude 모델은 temperature 지정을 거부한다.
            },
        )
        return _parse_claude(data)

    # GPT 추론 모델은 temperature 지정을 거부하는 경우가 있어 보내지 않는다.
    data = _post(
        f"{base}/chat/completions",
        headers,
        {
            "model": model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
        },
    )
    return _parse_openai(data)


def _parse_gemini(data: dict) -> GatewayResult:
    parts = ((data.get("candidates") or [{}])[0].get("content") or {}).get("parts") or []
    text = "".join(str(part.get("text") or "") for part in parts if not part.get("thought"))
    meta = data.get("usageMetadata") or {}
    return GatewayResult(
        text=text.strip(),
        prompt_tokens=int(meta.get("promptTokenCount") or 0),
        output_tokens=int(meta.get("candidatesTokenCount") or 0),
        total_tokens=int(meta.get("totalTokenCount") or 0),
        thoughts_tokens=int(meta.get("thoughtsTokenCount") or 0),
    )


def _parse_claude(data: dict) -> GatewayResult:
    blocks = data.get("content") or []
    text = "".join(str(block.get("text") or "") for block in blocks if block.get("type") == "text")
    usage = data.get("usage") or {}
    prompt = int(usage.get("input_tokens") or 0)
    output = int(usage.get("output_tokens") or 0)
    return GatewayResult(text=text.strip(), prompt_tokens=prompt, output_tokens=output, total_tokens=prompt + output)


def _parse_openai(data: dict) -> GatewayResult:
    message = ((data.get("choices") or [{}])[0].get("message") or {})
    content = message.get("content") or ""
    if isinstance(content, list):
        content = "".join(str(part.get("text") or "") for part in content if isinstance(part, dict))
    usage = data.get("usage") or {}
    details = usage.get("completion_tokens_details") or {}
    return GatewayResult(
        text=str(content).strip(),
        prompt_tokens=int(usage.get("prompt_tokens") or 0),
        output_tokens=int(usage.get("completion_tokens") or 0),
        total_tokens=int(usage.get("total_tokens") or 0),
        thoughts_tokens=int(details.get("reasoning_tokens") or 0),
    )


def list_models() -> list[str]:
    data = _http().get(f"{get_base_url()}/models", headers=_headers(get_api_key()))
    if data.status_code >= 400:
        raise GatewayError(data.status_code, data.text)
    body = data.json()
    items = body.get("data") if isinstance(body, dict) else body
    return sorted(str(item.get("id") if isinstance(item, dict) else item) for item in (items or []))


def credit_status() -> dict | None:
    """남은 크레딧과 게이지 기준. 키가 없거나 조회에 실패하면 None.

    quota는 다 쓴 조직 지급분을 빼고 '남음 + 월 배정·구매분 사용량'으로 잡는다.
    """
    try:
        response = _http().get(f"{get_base_url()}/credits", headers=_headers(get_api_key()), timeout=5.0)
        if response.status_code >= 400:
            return None
        body = response.json() or {}
        remaining = float((body.get("total") or {}).get("remaining"))
        monthly = body.get("monthly_allocated") or {}
        purchased = body.get("purchased") or {}
        used = float(monthly.get("used") or 0) + float(purchased.get("used") or 0)
        return {
            "remaining": remaining,
            "quota": remaining + used,
            "renewal_date": str(monthly.get("renewal_date") or ""),
        }
    except Exception:
        return None
