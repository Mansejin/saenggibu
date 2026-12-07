from __future__ import annotations

from unittest.mock import patch

import pytest

from src.saenggibu import auto_review as ar

LIMITS = {"unit": "byte", "min": 30, "max": 60, "hard_max": 90}


@pytest.fixture(autouse=True)
def _limits(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr("src.saenggibu.auto_review.get_volume_limits", lambda key: LIMITS)
    monkeypatch.setattr("src.saenggibu.inspector.runner.get_volume_limits", lambda key: LIMITS)
    monkeypatch.delenv("SGB_AUTO_REVISE", raising=False)


def test_volume_instruction_mentions_bytes():
    text = ar.volume_instruction("행발")
    assert "30~60byte" in text and "90byte" in text


def test_clean_text_is_not_revised():
    text = "수업에 성실하게 참여함."  # 33byte, 한도 30~60 안
    with patch.object(ar, "generate_text", return_value=text) as gen:
        assert ar.write_and_review(section_key="행발", system="s", user="u") == text
    assert gen.call_count == 1


def test_short_text_is_expanded_with_original_request():
    longer = "수업에 성실하게 참여하며 꼼꼼히 기록함."
    with patch.object(ar, "generate_text", side_effect=["짧음.", longer]) as gen:
        assert ar.write_and_review(section_key="행발", system="s", user="원래 메모") == longer
    assert gen.call_count == 2
    assert "원래 메모" in gen.call_args.kwargs["user"]


def test_over_limit_is_revised_once():
    long_text = "수업에 성실하게 참여함. " * 10
    with patch.object(ar, "generate_text", side_effect=[long_text, "짧게 고친 본문임."]) as gen:
        result = ar.write_and_review(section_key="행발", system="s", user="u")
    assert result == "짧게 고친 본문임."
    assert gen.call_count == 2
    assert "NEIS 용량 초과" in gen.call_args.kwargs["user"]


def test_warning_only_is_not_revised():
    text = "반드시 성공할 학생임."  # 추측 표현 경고만
    with patch.object(ar, "generate_text", return_value=text) as gen:
        assert ar.write_and_review(section_key="행발", system="s", user="u") == text
    assert gen.call_count == 1


def test_real_name_is_revised():
    with patch.object(ar, "generate_text", side_effect=["홍길동은 성실함.", "성실함."]) as gen:
        result = ar.write_and_review(section_key="행발", system="s", user="u", student_names=["홍길동"])
    assert result == "성실함."
    assert gen.call_count == 2


def test_worse_revision_keeps_original():
    first = "학원 수업도 성실히 들음."  # 금지 표현 1개
    worse = "학원과 과외를 병행함. " * 10  # 금지 표현 + 용량 초과
    with patch.object(ar, "generate_text", side_effect=[first, worse]):
        assert ar.write_and_review(section_key="행발", system="s", user="u") == first


def test_revise_failure_keeps_original():
    first = "학원 수업도 성실히 들음."
    with patch.object(ar, "generate_text", side_effect=[first, RuntimeError("503")]):
        assert ar.write_and_review(section_key="행발", system="s", user="u") == first


def test_can_be_disabled(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setenv("SGB_AUTO_REVISE", "0")
    with patch.object(ar, "generate_text", return_value="학원 수업도 들음.") as gen:
        ar.write_and_review(section_key="행발", system="s", user="u")
    assert gen.call_count == 1


def test_target_bytes_sets_range_and_direction():
    options = ar.WriteOptions.from_dict({"target_bytes": 60, "direction": "담백하게"})
    limits = ar.effective_limits("행발", options)
    assert limits["max"] == 60 and limits["min"] == 50
    with patch.object(ar, "generate_text", return_value="수업에 성실하게 참여함. 꼼꼼함.") as gen:
        ar.write_and_review(section_key="행발", system="s", user="u", options=options)
    prompt = gen.call_args_list[0].kwargs["user"]
    assert "담백하게" in prompt and "50~60byte" in prompt
