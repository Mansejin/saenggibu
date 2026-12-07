# 이전 계획 — Vercel → Cloudflare 개인 계정 (Python Workers)

작성 2026-12-07. 대상 계정 `Sae3648@gmail.com's Account` (`cc156e59…`), 존 `mansejin.com`.

## 지금

| 항목 | 값 |
|------|-----|
| 앱 | FastAPI (`src.web.app:app`), Vercel Hobby `hnd1` |
| 주소 | `sgb.mansejin.com` → A `76.76.21.21` (Vercel, 프록시 끔) |
| 저장소 | Upstash Redis `saenggibu-kv` (Vercel Marketplace 연동) |
| 긴 작업 | 180초 예산 + 리스 300초로 끊어서 이어 실행 (`job_queue.py`), `BackgroundTasks`로 시작 |
| 새 주소 | `saenggibu.mansejin.com` → Worker `saenggibu` (지금은 "준비 중" 503) |
| CF 플랜 | **Workers Free** (2026-12-07 확인: CPU 한도 설정이 "Free plan" 오류로 거부됨) |

## 방식

Python Workers에서 FastAPI를 `workers.asgi.entrypoint(app)`로 띄운다. Docker·Containers는 쓰지 않는다.

## 먼저 풀어야 할 것

### 1. 플랜 — Workers Paid 필요

무료 플랜은 요청당 CPU 10ms다. Python 런타임 위에서 FastAPI 라우팅·JSON·AES-GCM 복호화만 해도 넘길 가능성이 높다. Gemini 응답을 기다리는 시간은 CPU에 안 잡히지만, 학생 목록·엑셀 내보내기처럼 데이터를 많이 다루는 요청이 걸린다.

→ Workers Paid(월 $5, CPU 기본 30초)로 올린다. 대시보드 → Workers & Pages → 플랜에서 직접 가입.

### 2. 동기 I/O → 비동기

Python Workers에는 소켓이 없어서 외부 호출은 JS `fetch`(비동기)로 나간다. 지금 코드는 동기 호출이다.

| 곳 | 지금 | 바꿀 것 |
|----|------|---------|
| `datastore.py` | `httpx.Client` (Upstash REST) | D1 바인딩 (`await env.DB.prepare(...)`) |
| `gemini_client.py` | `google-genai` 동기 호출 | 같은 SDK의 `client.aio` 또는 REST를 `httpx.AsyncClient`로 |
| `student_store`·`sample_store`·`job_queue`·`routes` | datastore 동기 호출 | `async def`로 전파 |

호출 경로 전체가 async로 바뀌는 게 이번 작업의 대부분이다.

### 3. 패키지 호환 — 스파이크로 확인

`fastapi`·`pydantic`·`cryptography`는 지원 확인됨. `google-genai`·`openpyxl`·`python-docx`(lxml)·`itsdangerous`·`python-multipart`는 배포해서 import·기본 동작을 확인한다. 안 되는 것만 대체한다 (예: Gemini는 REST 직접 호출).

## 단계

1. **Workers Paid 가입** (직접)
2. **스파이크** — 의존성 전체 import + Gemini 1회 호출 + docx·xlsx 읽기/쓰기를 하는 최소 Worker를 `saenggibu`에 올려 확인
3. **D1** — `saenggibu-db` 생성. 테이블 `kv(key TEXT PRIMARY KEY, value TEXT)`, `dir(dir TEXT, name TEXT, PRIMARY KEY(dir, name))`. `datastore.py`에 D1 백엔드 추가(로컬 디스크 백엔드는 유지). KV는 쓰지 않는다(쓰기 반영 최대 60초 지연 → 작업 리스·커서가 꼬임).
4. **async 전환** — 위 표 순서대로. 기존 pytest를 async에 맞춰 같이 고친다.
5. **작성 작업 실행 방식** — `BackgroundTasks` 대신, 브라우저가 `GET /api/jobs/{id}`를 폴링할 때 리스가 비어 있으면 그 요청 안에서 예산(`SGB_JOB_BUDGET_SEC`, 60초 내외)만큼 실행하고 응답한다. 브라우저가 폴링하는 동안만 진행된다. 창을 닫아도 계속 돌아야 하면 이후 Queues로 옮긴다.
6. **정적 파일** — `web/`을 Workers Static Assets로, `run_worker_first: true`.
7. **설정·비밀값** — `wrangler.jsonc`(`python_workers` 플래그, D1 바인딩, 커스텀 도메인 `saenggibu.mansejin.com`). `wrangler secret put`: `GEMINI_API_KEY`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `SGB_DATA_KEY`. **`SGB_DATA_KEY`는 Vercel과 같은 값** — 다르면 기존 데이터를 못 읽는다.
8. **데이터 복사** — Redis 전체를 관리자 PC `Backups/`에 백업 → Redis → D1 복사 스크립트(값은 이미 암호화 상태라 그대로). job은 옮기지 않는다.
9. **확인** — `saenggibu.mansejin.com`에서 `/health`, 로그인, 학생 목록, 엑셀 내보내기, 학생 1명 일괄 작성
10. **전환** — 복사 직전 Vercel 쓰기 중단 → 최종 복사 → `sgb.mansejin.com` A 레코드 삭제, 같은 Worker에 커스텀 도메인 추가. tools-site redirect는 주소가 같아 그대로.
11. **정리** — 2주 뒤 Vercel 프로젝트·Upstash 삭제.

## 되돌리기

10단계 전까지 Vercel이 그대로 서비스한다. 전환 뒤 문제가 생기면 `sgb.mansejin.com`을 A `76.76.21.21`(프록시 끔)로 되돌린다. 전환 뒤 D1에만 생긴 데이터는 Redis로 다시 복사해야 한다.

## 비교로 남겨 둔 안

- Containers: 코드 변경 거의 없음, Workers Paid 필요. async 전환이 부담되면 이쪽.
- TypeScript 재작성: 무료 플랜 가능성, 작업량 최대.
