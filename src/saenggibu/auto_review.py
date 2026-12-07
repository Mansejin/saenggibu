"""작성 직후 자동 검수 → 문제가 있으면 한 번 고쳐 쓰기."""

from __future__ import annotations

import logging
import os

from .gemini_client import generate_text
from .inspector.issues import InspectReport
from .inspector.rules import get_volume_limits
from .inspector.runner import inspect_text

logger = logging.getLogger(__name__)

# 고쳐 쓸 대상: 오류(용량 초과·금지 항목)와 실명 노출. 나머지 경고·info는 그대로 둔다.
_REVISE_SEVERITIES = ("error",)
_REVISE_CODES = ("real_name",)


def _needs_revise(issue) -> bool:
    return issue.severity in _REVISE_SEVERITIES or issue.code in _REVISE_CODES


def auto_revise_enabled() -> bool:
    return os.getenv("SGB_AUTO_REVISE", "1").strip().lower() not in ("0", "false", "no", "off")


def volume_instruction(section_key: str) -> str:
    limits = get_volume_limits(section_key)
    low, high = limits["min"], limits["max"]
    return (
        f"분량: NEIS 기준 {low}~{high}byte "
        f"(한글 1자 3byte, 영문·숫자·공백 1byte, 줄바꿈 2byte. 한글 약 {low // 3}~{high // 3}자). "
        f"{limits['hard_max']}byte를 절대 넘기지 마세요."
    )


def _problems(report: InspectReport) -> list[str]:
    lines = []
    for issue in report.issues:
        if not _needs_revise(issue):
            continue
        detail = f" ({issue.detail})" if issue.detail else ""
        lines.append(f"- {issue.message}{detail}")
    return lines


def _score(report: InspectReport) -> tuple[int, int]:
    return (report.error_count, report.warning_count)


def write_and_review(
    *,
    section_key: str,
    system: str,
    user: str,
    student_names: list[str] | None = None,
) -> str:
    student_name = (student_names or [""])[0]
    text = generate_text(system=system, user=user, student_names=student_names, tier="pro")
    if not auto_revise_enabled():
        return text

    report = inspect_text(text, section_key=section_key, student_name=student_name)
    problems = _problems(report)
    if not problems:
        return text

    revise_user = (
        "아래 생활기록부 본문을 검수했더니 문제가 있었습니다. 지적된 문제만 고치고, "
        "내용·사실·문체는 그대로 유지해 본문만 다시 출력하세요.\n\n"
        "## 검수 결과\n" + "\n".join(problems) + "\n\n"
        f"## {volume_instruction(section_key)}\n\n"
        f"## 본문\n{text}"
    )
    try:
        revised = generate_text(system=system, user=revise_user, student_names=student_names, tier="pro")
    except Exception as exc:  # 고쳐 쓰기 실패는 원본을 살린다
        logger.warning("auto revise failed for %s: %s", section_key, exc)
        return text

    revised_report = inspect_text(revised, section_key=section_key, student_name=student_name)
    if _score(revised_report) <= _score(report):
        return revised
    return text
