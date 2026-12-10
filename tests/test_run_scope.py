from __future__ import annotations

from src.saenggibu import job_queue
from src.saenggibu.job_queue import RunJob
from src.saenggibu.models import StudentInput


def _student(sid: str, class_num: int) -> StudentInput:
    return StudentInput(
        id=sid,
        name=sid,
        grade=2,
        class_num=class_num,
        number=1,
        notes={"write_targets": ["세특"]},
        subjects={"윤사": {"content": "토론"}},
    )


def test_plan_tasks_limits_to_class(monkeypatch) -> None:
    monkeypatch.setattr(job_queue, "list_students", lambda: [_student("a", 1), _student("b", 3)])
    job = RunJob(id="job1", section="세특", grade=2, class_num=3)
    assert job_queue._plan_tasks(job) == [["b", "세특"]]
    assert len(job_queue._plan_tasks(RunJob(id="job2", section="세특"))) == 2
