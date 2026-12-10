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


def test_run_wave_reports_each_finish(monkeypatch) -> None:
    monkeypatch.setattr(job_queue, "generate_for_student", lambda student, **_: student)
    runnable = [(_student("a", 1), "세특"), (_student("b", 1), "세특"), (_student("c", 1), "세특")]
    seen: list[tuple[int, int]] = []
    results = job_queue._run_wave("job", runnable, on_done=lambda count, rest: seen.append((count, len(rest))))
    assert seen == [(1, 2), (2, 1), (3, 0)]
    assert [student.id for student, _ in results] == ["a", "b", "c"]
