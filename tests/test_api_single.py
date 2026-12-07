from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from tests.test_api_students import _auth_headers, client  # noqa: F401  (fixture 재사용)


def test_inspect_text_reports_banned_item(client: TestClient):  # noqa: F811
    headers = _auth_headers(client)
    res = client.post("/api/inspect/text", json={"text": "방과후 수업에 성실히 참여함.", "section": "세특", "subject": "윤리"}, headers=headers)
    assert res.status_code == 200
    body = res.json()
    assert body["section_key"] == "세특:윤리"
    assert body["volume"]["bytes"] > 0
    codes = {issue["code"] for issue in body["report"]["issues"]}
    assert "after_school" in codes


def test_inspect_text_requires_text(client: TestClient):  # noqa: F811
    res = client.post("/api/inspect/text", json={"text": "  "}, headers=_auth_headers(client))
    assert res.status_code == 400


def test_generate_single_passes_options(client: TestClient):  # noqa: F811
    headers = _auth_headers(client)
    with patch("src.web.routes.generate_single", return_value=("행발", "성실하게 참여함.")) as gen:
        res = client.post(
            "/api/generate/single",
            json={"section": "행발", "notes": "성실함", "target_bytes": 600, "direction": "담백하게"},
            headers=headers,
        )
    assert res.status_code == 200
    body = res.json()
    assert body["text"] == "성실하게 참여함."
    assert body["volume"]["max"] == 600
    options = gen.call_args.kwargs["options"]
    assert options.target_bytes == 600 and options.direction == "담백하게"


def test_generate_single_validation_error(client: TestClient):  # noqa: F811
    headers = _auth_headers(client)
    with patch("src.web.routes.generate_single", side_effect=ValueError("행발 메모를 입력하세요.")):
        res = client.post("/api/generate/single", json={"section": "행발"}, headers=headers)
    assert res.status_code == 400
