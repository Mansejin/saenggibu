"""수행평가 '사상가 SNS 만들기' 입력과 세특 프롬프트 반영."""

from __future__ import annotations

from typing import Any

from .models import StudentInput
from .student_store import add_student, delete_student, list_students, save_student

KEY = "thinker_sns"
FIELDS = ("thinker", "evaluation", "follow", "follow_thinker", "reason")
MEMO_FIELDS = ("career", "assessment_type", "topic", "content")
# 표의 칸 이름 → 창체 영역
CHANGCHE_FIELDS = {"jayul": "자율", "dongari": "동아리", "jinro": "진로"}
FOLLOW_CHOICES = ("팔로우", "언팔로우")
# 세특 전체 분량에서 이 수행평가가 차지할 비중(%)
SHARE_PERCENT = 40


def normalize(raw: Any) -> dict[str, str]:
    data = raw if isinstance(raw, dict) else {}
    out = {field: str(data.get(field) or "").strip() for field in FIELDS}
    follow = out["follow"].replace(" ", "")
    if follow in ("언팔", "언팔로우", "unfollow"):
        out["follow"] = "언팔로우"
    elif follow in ("팔로우", "팔", "follow"):
        out["follow"] = "팔로우"
    else:
        out["follow"] = "팔로우" if (out["follow_thinker"] or out["reason"]) else ""
    return out


def from_info(info: dict[str, Any] | None) -> dict[str, str]:
    return normalize((info or {}).get(KEY))


def has_data(data: dict[str, str]) -> bool:
    return any(data.get(field) for field in ("thinker", "evaluation", "follow_thinker", "reason"))


def prompt_block(info: dict[str, Any] | None, *, has_other_content: bool) -> str:
    data = from_info(info)
    if not has_data(data):
        return ""
    lines = [
        "## 수행평가: 사상가 SNS 만들기 (논술형)",
        "- 활동 설명: 학생이 사상가 한 명을 정해, 자신이 그 사상가라면 사회 관계망 서비스(SNS) 피드에 "
        "어떤 게시물을 올릴지 사상의 핵심 개념을 바탕으로 구성하고, 그 사상가가 팔로우(또는 언팔로우)할 "
        "다른 사상가를 골라 이유를 논술함.",
    ]
    if data["thinker"]:
        lines.append(f"- 학생이 정한 사상가: {data['thinker']}")
    if data["evaluation"]:
        lines.append(f"- 교사 평가: {data['evaluation']}")
    if data["follow_thinker"]:
        lines.append(f"- {data['follow'] or '팔로우'}할 사상가로 고른 인물: {data['follow_thinker']}")
    if data["reason"]:
        lines.append(f"- 그 이유: {data['reason']}")
    lines.append("")
    lines.append("### 수행평가 반영 지침")
    if has_other_content:
        lines.append(
            f"- 전체 분량의 약 {SHARE_PERCENT}%를 이 수행평가 내용으로 쓰고, 나머지는 위 활동 내용으로 씁니다."
        )
    else:
        lines.append(
            "- 다른 활동 내용이 없으므로 이 수행평가 내용만으로 씁니다. 없는 활동을 지어내지 않습니다."
        )
    lines.append(
        "- 어떤 사상가를 골랐고 그 사상을 게시물로 어떻게 풀어냈는지, 팔로우·언팔로우 선택과 근거에서 "
        "드러난 사상 간 비교·이해를 교사 평가에 근거해 씁니다."
    )
    lines.append("- 교사 평가에 없는 게시물 내용·개념·수준 평가는 덧붙이지 않습니다.")
    lines.append("- 특정 서비스 상호명(인스타그램 등)은 쓰지 않고, 입력에 적힌 사상가 이름은 그대로 씁니다.")
    return "\n".join(lines)


def preserve(existing: dict[str, dict[str, Any]], incoming: dict[str, dict[str, Any]]) -> dict[str, dict[str, Any]]:
    """다른 화면에서 과목 메모를 통째로 바꿔도 수행평가 입력은 남긴다."""
    for subject, info in incoming.items():
        if not isinstance(info, dict) or KEY in info:
            continue
        old = (existing.get(subject) or {}).get(KEY)
        if old:
            info[KEY] = old
    return incoming


def _to_int(value: Any) -> int:
    try:
        return int(str(value).strip())
    except (TypeError, ValueError):
        return 0


def _has_content(student: StudentInput) -> bool:
    """이름 말고 남은 메모나 작성본이 있는가."""
    if any(student.generated.values()):
        return True
    if str(student.notes.get("행발") or student.notes.get("행발_notes") or "").strip():
        return True
    if any(str(value or "").strip() for value in student.changche.values()):
        return True
    for info in student.subjects.values():
        if any(str(info.get(key) or "").strip() for key in (*MEMO_FIELDS, "notes")):
            return True
        if has_data(info.get(KEY) or {}):
            return True
    return False


def save_rows(subject: str, grade: int, class_num: int, rows: list[dict[str, Any]]) -> dict[str, Any]:
    subject = subject.strip()
    subject_cols = (*FIELDS, *MEMO_FIELDS)
    if not subject and any(key in row for row in rows for key in subject_cols):
        raise ValueError("과목명을 입력하세요.")
    if grade <= 0 or class_num <= 0:
        raise ValueError("학년과 반을 고르세요.")

    by_number: dict[int, StudentInput] = {}
    by_id: dict[str, StudentInput] = {}
    for student in list_students():
        by_id[student.id] = student
        if student.grade == grade and student.class_num == class_num:
            by_number.setdefault(student.number, student)

    created: list[str] = []
    updated: list[str] = []
    errors: list[str] = []
    seen_numbers: set[int] = set()
    deleted: list[str] = []

    for index, row in enumerate(rows, start=1):
        name = str(row.get("name") or "").strip()
        number = _to_int(row.get("number"))
        student_id = str(row.get("student_id") or "").strip()
        # 표에 있는 칸만 고친다: 세특 메모 표는 수행평가를, 수행평가 표는 진로·주제를 건드리지 않는다.
        has_sns_cols = any(field in row for field in FIELDS)
        data = normalize(row) if has_sns_cols else {}
        memo = {key: str(row.get(key) or "").strip() for key in MEMO_FIELDS if key in row}
        haengbal = str(row.get("haengbal") or "").strip() if "haengbal" in row else None
        changche = {
            section: str(row.get(key) or "").strip() for key, section in CHANGCHE_FIELDS.items() if key in row
        }
        has_subject_values = has_data(data) or any(memo.values())
        has_values = has_subject_values or bool(haengbal) or any(changche.values())
        if not student_id and not name and not has_values:
            continue
        if number <= 0:
            errors.append(f"{index}행: 번호를 숫자로 적어 주세요.")
            continue
        if number in seen_numbers:
            errors.append(f"{index}행: {number}번이 두 번 들어 있습니다.")
            continue
        seen_numbers.add(number)

        student = by_id.get(student_id) if student_id else by_number.get(number)
        if student is None:
            if not name:
                errors.append(f"{index}행: {number}번은 등록되지 않은 학생입니다. 이름을 적어 주세요.")
                continue
            student = StudentInput(
                id="",
                name=name,
                grade=grade,
                class_num=class_num,
                number=number,
                notes={"행발": "", "keywords": [], "write_targets": []},
            )
            is_new = True
        else:
            is_new = False
            if name:
                student.name = name
            student.number = number

        info = student.subjects.get(subject) if subject else None
        if info is None and has_subject_values:
            info = {}
            student.subjects[subject] = info
        if info is not None:
            for key, value in memo.items():
                info[key] = value
                if key == "content":
                    # 활동 내용은 예전 형식(notes, activities)과 같은 값으로 맞춘다.
                    info["notes"] = value
                    info["activities"] = [value] if value else []
            if has_sns_cols:
                if has_data(data):
                    info[KEY] = data
                else:
                    info.pop(KEY, None)
        if haengbal is not None:
            student.notes["행발"] = haengbal
            student.notes.pop("행발_notes", None)
        for section, value in changche.items():
            student.changche[section] = value

        # 값을 넣은 영역은 작성 항목에 넣는다.
        wanted = []
        if haengbal:
            wanted.append("행발")
        if has_subject_values:
            wanted.append("세특")
        wanted.extend(section for section, value in changche.items() if value)
        targets = student.notes.get("write_targets")
        targets = list(targets) if isinstance(targets, list) else []
        if targets or is_new:
            student.notes["write_targets"] = [*targets, *(s for s in wanted if s not in targets)]

        # 등록된 학생의 행을 이름까지 모두 비우면 그 학생을 지운다.
        if not is_new and student_id and not name and not has_values:
            if _has_content(student):
                save_student(student)
                updated.append(student.id)
                errors.append(
                    f"{number}번 {student.name}: 다른 탭이나 작성본에 내용이 있어 지우지 않았습니다. 행 끝의 ×로 삭제하세요."
                )
            else:
                delete_student(student.id)
                deleted.append(student.id)
            continue

        if is_new:
            saved = add_student(student)
            created.append(saved.id)
            by_number[number] = saved
        else:
            save_student(student)
            updated.append(student.id)

    return {
        "created": len(created),
        "updated": len(updated),
        "errors": errors,
        "deleted": len(deleted),
        "created_ids": created,
        "updated_ids": updated,
    }
