"""BAZE 게이트웨이에서 쓸 수 있는 모델 ID 목록 출력 (키 값은 출력하지 않음).

  python scripts/baze-models.py            # 전체
  python scripts/baze-models.py gemini gpt # 이름에 포함된 것만
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from src.saenggibu import config  # noqa: E402,F401  (.env·.env.local 로드)
from src.saenggibu.baze_gateway import list_models  # noqa: E402


def main() -> None:
    needles = [arg.lower() for arg in sys.argv[1:]]
    for model in list_models():
        if not needles or any(needle in model.lower() for needle in needles):
            print(model)


if __name__ == "__main__":
    main()
