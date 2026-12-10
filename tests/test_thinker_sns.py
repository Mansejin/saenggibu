from __future__ import annotations

from pathlib import Path

import pytest

from src.saenggibu import student_store, thinker_sns
from src.saenggibu.models import StudentInput


@pytest.fixture()
def store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    monkeypatch.setattr(student_store, "STUDENTS_DIR", tmp_path)
    monkeypatch.setattr(student_store, "ensure_data_dirs", lambda: None)
    return tmp_path


ROW = {
    "number": 3,
    "name": "김민수",
    "thinker": "칸트",
    "evaluation": "정언명령을 게시물로 풀어냄",
    "follow": "언팔",
    "follow_thinker": "벤담",
    "reason": "결과보다 동기를 중시하기 때문",
}


def test_prompt_block_uses_share_and_fields() -> None:
    block = thinker_sns.prompt_block({"thinker_sns": ROW}, has_other_content=True)
    assert "칸트" in block and "벤담" in block
    assert "언팔로우할 사상가" in block
    assert "약 40%" in block


def test_prompt_block_without_other_content() -> None:
    block = thinker_sns.prompt_block({"thinker_sns": ROW}, has_other_content=False)
    assert "40%" not in block
    assert "수행평가 내용만으로" in block


def test_prompt_block_empty() -> None:
    assert thinker_sns.prompt_block({"content": "토론"}, has_other_content=True) == ""


def test_save_rows_creates_then_updates(store: Path) -> None:
    first = thinker_sns.save_rows("윤리와 사상", 2, 3, [ROW])
    assert (first["created"], first["updated"], first["errors"]) == (1, 0, [])
    student = student_store.list_students()[0]
    assert student.subjects["윤리와 사상"]["thinker_sns"]["follow"] == "언팔로우"
    assert student.notes["write_targets"] == ["세특"]

    second = thinker_sns.save_rows("윤리와 사상", 2, 3, [{**ROW, "name": "", "thinker": "밀"}])
    assert second["updated"] == 1 and second["created"] == 0
    student = student_store.list_students()[0]
    assert student.name == "김민수"
    assert student.subjects["윤리와 사상"]["thinker_sns"]["thinker"] == "밀"


def test_save_rows_reports_unknown_number_without_name(store: Path) -> None:
    result = thinker_sns.save_rows("윤리와 사상", 2, 3, [{**ROW, "name": ""}])
    assert result["created"] == 0
    assert "이름을 적어 주세요" in result["errors"][0]


def test_save_rows_adds_setuk_target(store: Path) -> None:
    student_store.add_student(
        StudentInput(id="", name="이서연", grade=2, class_num=3, number=7, notes={"write_targets": ["행발"]})
    )
    thinker_sns.save_rows("윤리와 사상", 2, 3, [{**ROW, "number": 7, "name": ""}])
    student = student_store.list_students()[0]
    assert student.notes["write_targets"] == ["행발", "세특"]


def test_save_rows_stores_other_activity(store: Path) -> None:
    thinker_sns.save_rows("윤사", 2, 3, [{**ROW, "content": "토론 수업에서 반론 제시"}])
    info = student_store.list_students()[0].subjects["윤사"]
    assert info["content"] == "토론 수업에서 반론 제시"
    assert info["thinker_sns"]["thinker"] == "칸트"


def test_memo_rows_keep_assessment(store: Path) -> None:
    thinker_sns.save_rows("윤사", 2, 3, [ROW])
    thinker_sns.save_rows(
        "윤사", 2, 3, [{"number": 3, "career": "철학과", "topic": "칸트의 의무론", "content": "발표함"}]
    )
    info = student_store.list_students()[0].subjects["윤사"]
    assert info["career"] == "철학과" and info["topic"] == "칸트의 의무론"
    assert info["thinker_sns"]["thinker"] == "칸트"


def test_haengbal_and_changche_rows(store: Path) -> None:
    thinker_sns.save_rows("", 2, 3, [{"number": 3, "name": "김민수", "haengbal": "성실함"}])
    thinker_sns.save_rows("", 2, 3, [{"number": 3, "jayul": "학급 회장", "dongari": "", "jinro": ""}])
    student = student_store.list_students()[0]
    assert student.notes["행발"] == "성실함"
    assert student.changche["자율"] == "학급 회장"
    assert student.notes["write_targets"] == ["행발", "자율"]
    assert student.subjects == {}


def test_subject_required_for_subject_columns(store: Path) -> None:
    with pytest.raises(ValueError):
        thinker_sns.save_rows("", 2, 3, [ROW])


def test_cleared_row_deletes_student(store: Path) -> None:
    thinker_sns.save_rows("", 2, 3, [{"number": 1, "name": "김민수", "haengbal": ""}, {"number": 2, "name": "이서연", "haengbal": "성실함"}])
    one, two = sorted(student_store.list_students(), key=lambda s: s.number)
    # 1번은 이름만 있던 학생, 2번은 행발이 있지만 세특 표에서 비운다.
    result = thinker_sns.save_rows(
        "윤사",
        2,
        3,
        [
            {"student_id": one.id, "number": 1, "name": "", "career": "", "topic": "", "content": ""},
            {"student_id": two.id, "number": 2, "name": "", "career": "", "topic": "", "content": ""},
        ],
    )
    assert result["deleted"] == 1 and len(result["errors"]) == 1
    assert [s.name for s in student_store.list_students()] == ["이서연"]


def test_preserve_keeps_assessment() -> None:
    existing = {"윤사": {"content": "a", "thinker_sns": {"thinker": "칸트"}}}
    merged = thinker_sns.preserve(existing, {"윤사": {"content": "b"}})
    assert merged["윤사"]["thinker_sns"] == {"thinker": "칸트"}


def test_registry_round_trip(store: Path) -> None:
    thinker_sns.save_rows("윤사", 2, 3, [ROW])
    students = student_store.list_students()
    headers = student_store.registry_headers(students)
    assert "세특_윤사_SNS사상가" in headers
    row = student_store.student_to_registry_row(students[0], ["윤사"])
    restored = student_store.student_from_row(row)
    assert restored.subjects["윤사"]["thinker_sns"]["follow_thinker"] == "벤담"
