from __future__ import annotations

import re
from typing import Any

from ..config import CHANGCHE_SUBSECTIONS
from ..neis_counter import neis_counter_byte_len
from ..pattern_analyzer import load_patterns

# NEIS 입력란 바이트 한도 (neis-counter · 2026 고교학점제 기준)
DEFAULT_BYTE_LIMITS: dict[str, dict[str, int]] = {
    "행발": {"min": 250, "max": 850, "hard_max": 900},
    "세특": {"min": 1350, "max": 1490, "hard_max": 1500},
    "창체": {"min": 100, "max": 1400, "hard_max": 1500},
}

# 금지·주의 표현 (prompts/saenggibu.md 기반)
FORBIDDEN_PATTERNS: list[tuple[str, str, str]] = [
    (r"석차|등수|\d+\s*등|\d+\s*위", "ranking", "순위·석차 언급은 기재할 수 없습니다."),
    (r"\d+\s*점", "score", "평가 점수는 기재하지 않습니다."),
    (r"사교육|학원|과외|인강", "private_education", "사교육 유무는 기재하지 않습니다."),
    (
        r"가정환경|경제적\s*어려움|부모님?(의)?\s*직업|맞벌이|한부모"
        r"|(아버지|어머니|아빠|엄마|부친|모친|부모님?)(가|이|는|은|께서)?\s*[^.\n]{0,10}"
        r"(의사|변호사|판사|검사|교수|교사|공무원|군인|경찰|사업가|사장|대표|임원|회사원|직업)",
        "family", "가정환경·가족 사정은 기재하지 않습니다."),
    (r"외모|키가|몸무게|잘생|예쁘", "appearance", "외모 관련 기재는 피합니다."),
    (r"우울|자해|정신과|ADHD|장애", "health_sensitive", "건강·정신 민감 정보는 신중히 다루어야 합니다."),
    # 2026 기재요령: 특기사항 입력 금지 항목
    (r"대회|수상|입상|공모전", "contest_award", "대회 참여·수상 실적은 기재할 수 없습니다."),
    (r"토익|토플|텝스|TOEIC|TOEFL|TEPS|HSK|JLPT|DELF|어학\s*성적|공인\s*어학", "language_test", "공인어학시험 성적은 기재할 수 없습니다."),
    (r"K-?MOOC|무크|온라인\s*공개\s*강좌", "online_course", "온라인 공개강좌 이수 사실은 기재할 수 없습니다."),
    (r"방과\s*후", "after_school", "방과후학교 활동은 기재할 수 없습니다."),
    (r"소논문", "thesis", "소논문(연구보고서) 관련 사항은 기재할 수 없습니다 (예외 과목 제외)."),
]

WARNING_PATTERNS: list[tuple[str, str, str]] = [
    (r"최고|최상|1등|탁월|뛰어난|우수한|뛰어남", "exaggeration", "과장·평가적 형용사가 많습니다."),
    (r"다른\s*학생|타\s*학생|반\s*에서\s*유일", "comparison", "다른 학생과의 비교 표현이 있습니다."),
    (r"반드시|확실히|틀림없이", "speculation", "추측·단정적 표현이 있습니다."),
]

EXAGGERATION_THRESHOLD = 3


def measure_volume(text: str, section_key: str) -> int:
    """NEIS 바이트 (hjh010501/neis-counter 규칙). section_key는 한도 조회용."""
    _ = section_key
    return neis_counter_byte_len(text)


def get_volume_limits(section_key: str) -> dict[str, Any]:
    kind = section_kind(section_key)
    defaults = DEFAULT_BYTE_LIMITS.get(kind, DEFAULT_BYTE_LIMITS["창체"])

    patterns = load_patterns() or {}
    sections = patterns.get("sections") or {}
    info = sections.get(kind)
    if isinstance(info, dict) and "byte_count" in info:
        bc = info["byte_count"]
        return {
            "unit": "byte",
            "min": int(bc.get("min", defaults["min"])),
            "max": int(bc.get("max", defaults["max"])),
            "hard_max": int(bc.get("hard_max", defaults["hard_max"])),
        }

    return {"unit": "byte", **defaults}


def section_kind(section_key: str) -> str:
    if section_key == "행발":
        return "행발"
    if section_key.startswith("세특:"):
        return "세특"
    if section_key.startswith("창체:"):
        return "창체"
    return section_key.split(":", 1)[0]


def iter_generated_fields(generated: dict[str, Any]) -> list[tuple[str, str]]:
    """(section_key, text) — 예: ('행발', '...'), ('세특:수학', '...')."""
    if not generated:
        return []

    fields: list[tuple[str, str]] = []
    haengbal = str(generated.get("행발") or "").strip()
    if haengbal:
        fields.append(("행발", haengbal))

    setuk = generated.get("세특") or {}
    if isinstance(setuk, dict):
        for subject, text in setuk.items():
            cleaned = str(text or "").strip()
            if cleaned:
                fields.append((f"세특:{subject}", cleaned))

    changche = generated.get("창체") or {}
    if isinstance(changche, dict):
        for key in CHANGCHE_SUBSECTIONS:
            cleaned = str(changche.get(key) or "").strip()
            if cleaned:
                fields.append((f"창체:{key}", cleaned))
        for key, text in changche.items():
            if key in CHANGCHE_SUBSECTIONS:
                continue
            cleaned = str(text or "").strip()
            if cleaned:
                fields.append((f"창체:{key}", cleaned))

    return fields


def find_pattern_matches(text: str, patterns: list[tuple[str, str, str]]) -> list[tuple[str, str, str, re.Match[str]]]:
    matches: list[tuple[str, str, str, re.Match[str]]] = []
    for pattern, code, message in patterns:
        for match in re.finditer(pattern, text, flags=re.IGNORECASE):
            matches.append((pattern, code, message, match))
    return matches
