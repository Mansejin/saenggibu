from __future__ import annotations

from io import BytesIO
from pathlib import Path

import pytest
from openpyxl import load_workbook

from src.saenggibu import sheet_book, student_store, thinker_sns


@pytest.fixture()
def store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    students = tmp_path / "students"
    students.mkdir()
    monkeypatch.setattr(student_store, "STUDENTS_DIR", students)
    monkeypatch.setattr(student_store, "ensure_data_dirs", lambda: None)
    return tmp_path


def _seed() -> None:
    thinker_sns.save_rows(
        "윤리와사상",
        2,
        3,
        [{"number": 1, "name": "김민수", "topic": "의무론", "content": "발표함", "thinker": "칸트", "follow": "팔로우"}],
    )
    thinker_sns.save_rows("", 2, 3, [{"number": 1, "haengbal": "성실함", "jayul": "회장"}])


def test_export_has_one_sheet_per_tab(store: Path) -> None:
    _seed()
    workbook = load_workbook(BytesIO(sheet_book.export_xlsx()))
    assert workbook.sheetnames == ["세특", "수행평가", "행발", "창체"]
    assert [c.value for c in workbook["세특"][1]] == sheet_book.sheet_headers("세특")
    assert [c.value for c in workbook["세특"][2]][:6] == [2, 3, 1, "김민수", "윤리와사상", None]
    assert workbook["수행평가"][2][5].value == "칸트"
    assert workbook["행발"][2][4].value == "성실함"
    assert workbook["창체"][2][4].value == "회장"


def test_round_trip(store: Path, tmp_path: Path) -> None:
    _seed()
    path = tmp_path / "book.xlsx"
    workbook = load_workbook(BytesIO(sheet_book.export_xlsx()))
    workbook["행발"].append([2, 3, 2, "이서연", "배려심 있음"])
    workbook["세특"]["I2"] = "발표하고 토론함"
    workbook.save(path)

    assert sheet_book.is_sheet_book(path)
    preview = sheet_book.preview(path)
    assert (preview["total"], preview["new_count"], preview["duplicate_count"]) == (2, 1, 1)
    result = sheet_book.import_book(path)
    assert (result["imported"], result["updated"], result["errors"]) == (1, 1, [])

    students = {s.name: s for s in student_store.list_students()}
    kim = students["김민수"]
    assert kim.subjects["윤리와사상"]["content"] == "발표하고 토론함"
    assert kim.subjects["윤리와사상"]["thinker_sns"]["thinker"] == "칸트"
    assert kim.changche["자율"] == "회장"
    assert students["이서연"].notes["행발"] == "배려심 있음"
