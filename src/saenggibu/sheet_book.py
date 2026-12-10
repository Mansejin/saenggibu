"""입력 표와 같은 모양의 엑셀 파일: 세특·수행평가·행발·창체를 시트로 나눈다."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path

from src.saenggibu import thinker_sns
from src.saenggibu.models import StudentInput
from src.saenggibu.student_store import list_students

BASE = (("학년", "grade"), ("반", "class_num"), ("번호", "number"), ("이름", "name"))

# 시트 이름 → (과목 열 여부, (머리글, 저장 칸) 목록)
SHEETS: dict[str, tuple[bool, tuple[tuple[str, str], ...]]] = {
    "세특": (
        True,
        (("진로", "career"), ("수행평가 형식", "assessment_type"), ("주제", "topic"), ("활동 내용", "content")),
    ),
    "수행평가": (
        True,
        (
            ("사상가", "thinker"),
            ("교사 평가", "evaluation"),
            ("구분", "follow"),
            ("대상 사상가", "follow_thinker"),
            ("이유", "reason"),
        ),
    ),
    "행발": (False, (("행발 메모", "haengbal"),)),
    "창체": (False, (("자율", "jayul"), ("동아리", "dongari"), ("진로", "jinro"))),
}
WIDE = {"활동 내용", "교사 평가", "이유", "주제", "행발 메모", "자율", "동아리"}


def sheet_headers(name: str) -> list[str]:
    with_subject, cols = SHEETS[name]
    return [h for h, _ in BASE] + (["과목"] if with_subject else []) + [h for h, _ in cols]


def _sorted(students: list[StudentInput]) -> list[StudentInput]:
    return sorted(students, key=lambda s: (s.grade, s.class_num, s.number))


def _sheet_rows(name: str, students: list[StudentInput]) -> list[list[object]]:
    rows: list[list[object]] = []
    for s in students:
        base: list[object] = [s.grade, s.class_num, s.number, s.name]
        if name == "행발":
            rows.append([*base, s.notes.get("행발") or s.notes.get("행발_notes") or ""])
        elif name == "창체":
            rows.append([*base, *(s.changche.get(key, "") for key in ("자율", "동아리", "진로"))])
        elif not s.subjects:
            # 과목이 아직 없는 학생도 채워 넣을 수 있게 한 줄 둔다.
            rows.append([*base, "", *("" for _ in SHEETS[name][1])])
        else:
            for subject, info in s.subjects.items():
                if name == "세특":
                    values = [
                        info.get("career", ""),
                        info.get("assessment_type", ""),
                        info.get("topic", ""),
                        info.get("content") or info.get("notes") or "",
                    ]
                else:
                    sns = info.get(thinker_sns.KEY) or {}
                    has = thinker_sns.has_data(sns)
                    values = [
                        sns.get("thinker", ""),
                        sns.get("evaluation", ""),
                        sns.get("follow", "") if has else "",
                        sns.get("follow_thinker", ""),
                        sns.get("reason", ""),
                    ]
                rows.append([*base, subject, *values])
    return rows


def export_xlsx(students: list[StudentInput] | None = None) -> bytes:
    from openpyxl import Workbook
    from openpyxl.styles import Alignment, Font
    from openpyxl.utils import get_column_letter

    rows = _sorted(students if students is not None else list_students())
    workbook = Workbook()
    workbook.remove(workbook.active)
    for name in SHEETS:
        sheet = workbook.create_sheet(name)
        headers = sheet_headers(name)
        sheet.append(headers)
        for cell in sheet[1]:
            cell.font = Font(bold=True)
        for row in _sheet_rows(name, rows):
            sheet.append(row)
        sheet.freeze_panes = "E2"
        for index, header in enumerate(headers, start=1):
            letter = get_column_letter(index)
            sheet.column_dimensions[letter].width = 48 if header in WIDE else 8 if index <= 3 else 14
            if header in WIDE:
                for cell in sheet[letter][1:]:
                    cell.alignment = Alignment(wrap_text=True, vertical="top")
    buffer = BytesIO()
    workbook.save(buffer)
    return buffer.getvalue()


def _read(path: Path) -> dict[str, list[dict[str, str]]] | None:
    """시트별 양식이면 시트 이름 → 행 목록, 아니면 None."""
    if path.suffix.lower() != ".xlsx":
        return None
    from openpyxl import load_workbook

    workbook = load_workbook(path, read_only=True, data_only=True)
    try:
        found = [name for name in workbook.sheetnames if name in SHEETS]
        if not found:
            return None
        book: dict[str, list[dict[str, str]]] = {}
        for name in found:
            rows_iter = workbook[name].iter_rows(values_only=True)
            try:
                headers = [str(cell or "").strip() for cell in next(rows_iter)]
            except StopIteration:
                continue
            rows = []
            for values in rows_iter:
                row = {
                    headers[i]: str(values[i] if values[i] is not None else "").strip()
                    for i in range(min(len(headers), len(values)))
                    if headers[i]
                }
                if any(row.values()):
                    rows.append(row)
            book[name] = rows
        return book
    finally:
        workbook.close()


def is_sheet_book(path: Path) -> bool:
    return _read(path) is not None


def _to_int(raw: str) -> int:
    try:
        return int(float(raw))
    except (TypeError, ValueError):
        return 0


def _plan(book: dict[str, list[dict[str, str]]]) -> tuple[list[tuple[str, int, int, str, list[dict]]], list[str], set]:
    """(시트, 학년, 반, 과목, 행 목록) 묶음과 오류, 파일에 나온 학생 키."""
    groups: dict[tuple[str, int, int, str], list[dict]] = {}
    errors: list[str] = []
    keys: set[tuple[int, int, int]] = set()
    for name, rows in book.items():
        with_subject, cols = SHEETS[name]
        for index, row in enumerate(rows, start=2):
            grade, class_num, number = (_to_int(row.get(key, "")) for key in ("학년", "반", "번호"))
            if grade <= 0 or class_num <= 0 or number <= 0:
                errors.append(f"{name} 시트 {index}행: 학년·반·번호를 숫자로 적어 주세요.")
                continue
            # 파일에 있는 열만 고친다.
            values = {key: row[header] for header, key in cols if header in row}
            subject = row.get("과목", "").strip() if with_subject else ""
            if with_subject and not subject:
                if any(values.values()):
                    errors.append(f"{name} 시트 {index}행: 과목을 적어 주세요.")
                    continue
                values = {}
            keys.add((grade, class_num, number))
            item = {"number": number, "name": row.get("이름", "").strip(), **values}
            groups.setdefault((name, grade, class_num, subject), []).append(item)
    plan = [(name, g, c, subject, rows) for (name, g, c, subject), rows in groups.items()]
    return plan, errors, keys


def preview(path: Path) -> dict[str, object]:
    plan, errors, keys = _plan(_read(path) or {})
    existing = {(s.grade, s.class_num, s.number) for s in list_students()}
    known = len(keys & existing)
    return {
        "sheet_book": True,
        "total": len(keys),
        "valid_count": len(keys),
        "new_count": len(keys) - known,
        "duplicate_count": known,
        "duplicates": [],
        "errors": errors,
    }


def import_book(path: Path) -> dict[str, object]:
    plan, errors, _ = _plan(_read(path) or {})
    created: set[str] = set()
    updated: set[str] = set()
    for name, grade, class_num, subject, rows in plan:
        result = thinker_sns.save_rows(subject, grade, class_num, rows)
        created.update(result["created_ids"])
        updated.update(result["updated_ids"])
        errors.extend(f"{name} 시트 {grade}학년 {class_num}반 {message}" for message in result["errors"])
    updated -= created
    return {"imported": len(created), "updated": len(updated), "skipped": 0, "errors": errors, "students": []}
