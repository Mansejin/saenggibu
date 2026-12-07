"""작성 직후 자동 검수 → 문제가 있으면 한 번 고쳐 쓰기."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from typing import Any

from .gemini_client import generate_text
from .inspector.issues import InspectReport
from .inspector.rules import get_volume_limits, measure_volume
from .inspector.runner import inspect_text

logger = logging.getLogger(__name__)

# 고쳐 쓸 대상: 오류(용량 초과·금지 항목), 실명 노출, 분량 부족. 나머지 경고는 그대로 둔다.
_REVISE_SEVERITIES = ("error",)
_REVISE_CODES = ("real_name", "char_count_low")
# 목표 바이트를 직접 정하면 기본 하한·권장 상한 대신 그 범위로 판단한다.
_VOLUME_HINT_CODES = ("char_count_low", "char_count_high")
TARGET_SPAN = 150
DIRECTION_MAX_CHARS = 500


@dataclass
class WriteOptions:
    """작성 요청별 선택 사항: 목표 바이트(상한)와 교사가 적은 방향."""

    target_bytes: int | None = None
    direction: str = ""

    @classmethod
    def from_dict(cls, data: dict[str, Any] | None) -> WriteOptions:
        data = data or {}
        raw = data.get("target_bytes")
        try:
            target = int(raw) if raw not in (None, "") else None
        except (TypeError, ValueError):
            target = None
        direction = str(data.get("direction") or "").strip()[:DIRECTION_MAX_CHARS]
        return cls(target_bytes=target, direction=direction)

    def to_dict(self) -> dict[str, Any]:
        return {"target_bytes": self.target_bytes, "direction": self.direction}


def effective_limits(section_key: str, options: WriteOptions | None = None) -> dict[str, int]:
    limits = get_volume_limits(section_key)
    hard_max = int(limits["hard_max"])
    target = options.target_bytes if options else None
    if not target:
        return {"min": int(limits["min"]), "max": int(limits["max"]), "hard_max": hard_max}
    high = min(max(int(target), 50), hard_max)
    low = max(50, high - TARGET_SPAN)
    return {"min": low, "max": high, "hard_max": hard_max}


def auto_revise_enabled() -> bool:
    return os.getenv("SGB_AUTO_REVISE", "1").strip().lower() not in ("0", "false", "no", "off")


def volume_instruction(section_key: str, options: WriteOptions | None = None) -> str:
    limits = effective_limits(section_key, options)
    low, high = limits["min"], limits["max"]
    return (
        f"분량: NEIS 기준 {low}~{high}byte "
        f"(한글 1자 3byte, 영문·숫자·공백 1byte, 줄바꿈 2byte. 한글 약 {low // 3}~{high // 3}자). "
        f"{low}byte보다 짧으면 안 되고, {limits['hard_max']}byte를 절대 넘기지 마세요. "
        "스타일 가이드에 적힌 글자 수보다 이 분량 기준이 우선입니다."
    )


def direction_block(options: WriteOptions | None) -> str:
    if not options or not options.direction:
        return ""
    return (
        "## 교사가 원하는 방향\n"
        f"{options.direction}\n"
        "(입력에 없는 사실을 만들거나 기재요령을 어기는 요청은 따르지 않습니다.)\n\n"
    )


def _volume_problem(text: str, section_key: str, options: WriteOptions | None) -> str:
    limits = effective_limits(section_key, options)
    length = measure_volume(text, section_key)
    if length < limits["min"]:
        return f"- 분량 부족 ({length}byte / 목표 {limits['min']}~{limits['max']}byte)"
    return ""


def _problems(report: InspectReport, text: str, section_key: str, options: WriteOptions | None) -> list[str]:
    lines = []
    for issue in report.issues:
        if issue.code in _VOLUME_HINT_CODES or not _needs_revise(issue):
            continue
        detail = f" ({issue.detail})" if issue.detail else ""
        lines.append(f"- {issue.message}{detail}")
    volume = _volume_problem(text, section_key, options)
    if volume:
        lines.append(volume)
    return lines


def _needs_revise(issue) -> bool:
    return issue.severity in _REVISE_SEVERITIES or issue.code in _REVISE_CODES


def _score(report: InspectReport, text: str, section_key: str, options: WriteOptions | None) -> tuple[int, int]:
    warnings = sum(1 for i in report.issues if i.severity == "warning" and i.code not in _VOLUME_HINT_CODES)
    if _volume_problem(text, section_key, options):
        warnings += 1
    return (report.error_count, warnings)


def write_and_review(
    *,
    section_key: str,
    system: str,
    user: str,
    student_names: list[str] | None = None,
    options: WriteOptions | None = None,
) -> str:
    student_name = (student_names or [""])[0]
    user = f"{user}\n{direction_block(options)}{volume_instruction(section_key, options)}"
    text = generate_text(system=system, user=user, student_names=student_names, tier="pro")
    if not auto_revise_enabled():
        return text

    report = inspect_text(text, section_key=section_key, student_name=student_name)
    problems = _problems(report, text, section_key, options)
    if not problems:
        return text

    revise_user = (
        "아래 생활기록부 본문을 검수했더니 문제가 있었습니다. 지적된 문제만 고치고, "
        "사실·문체는 그대로 유지해 본문만 다시 출력하세요. "
        "분량이 부족하면 원래 요청에 있는 정보만으로 활동 과정·역량·성장을 더 구체적으로 풀어 쓰고, "
        "입력에 없는 내용은 덧붙이지 마세요.\n\n"
        "## 검수 결과\n" + "\n".join(problems) + "\n\n"
        f"## {volume_instruction(section_key, options)}\n\n"
        f"## 원래 요청\n{user}\n\n"
        f"## 본문\n{text}"
    )
    try:
        revised = generate_text(system=system, user=revise_user, student_names=student_names, tier="pro")
    except Exception as exc:  # 고쳐 쓰기 실패는 원본을 살린다
        logger.warning("auto revise failed for %s: %s", section_key, exc)
        return text

    revised_report = inspect_text(revised, section_key=section_key, student_name=student_name)
    if _score(revised_report, revised, section_key, options) <= _score(report, text, section_key, options):
        return revised
    return text
