# 이전 계획 — Vercel → Cloudflare 개인 계정

작성 2026-12-07. 대상 계정 `Sae3648@gmail.com's Account` (`cc156e59…`), 존 `mansejin.com` (Free).

## 지금

| 항목 | 값 |
|------|-----|
| 앱 | FastAPI (`src.web.app:app`), Vercel Hobby `hnd1` |
| 주소 | `sgb.mansejin.com` → A `76.76.21.21` (Vercel, 프록시 끔) |
| 저장소 | Upstash Redis `saenggibu-kv` (Vercel Marketplace 연동) |
| 긴 작업 | 180초 예산 + 리스 300초로 끊어서 이어 실행 (`job_queue.py`) |
| 새 주소 | `saenggibu.mansejin.com` → Worker `saenggibu` (지금은 "준비 중" 503 자리 표시) |

## 방식: Cloudflare Containers

기존 FastAPI 앱을 Docker 이미지로 그대로 올리고, Worker `saenggibu`가 요청을 컨테이너로 넘긴다.

Python Workers(Pyodide)는 쓰지 않는다. `cryptography`·`google-genai`·`openpyxl`·`python-docx` 호환이 확실하지 않고, `BackgroundTasks`로 도는 작성 작업이 응답 뒤에 이어지지 않는다.

- 필요 조건: **Workers Paid 플랜 (월 $5)**. Containers는 무료 플랜에서 안 된다. API 권한으로는 가입 여부를 확인하지 못했다 → 대시보드에서 직접 확인.
- 인스턴스: `basic` 1개, `sleepAfter` 10분. 관리자 1명이 쓰는 규모라 포함 사용량 안에 들어갈 가능성이 높다.

## 단계

### 1단계 — 앱 이전 (저장소는 Upstash 그대로)

코드 변경을 최소로 하고 먼저 옮긴다. Upstash는 HTTPS REST라 어디서든 붙는다.

1. Workers Paid 확인·가입 (직접)
2. 저장소에 추가
   - `Dockerfile` — `python:3.12-slim`, `uvicorn src.web.app:app --host 0.0.0.0 --port 8080`
   - `wrangler.jsonc` — Worker `saenggibu`, `containers` + Durable Object 바인딩, 커스텀 도메인 `saenggibu.mansejin.com`
   - `worker/index.ts` — `@cloudflare/containers`의 `Container` 클래스로 모든 요청 전달, 환경변수는 `envVars`로 넘김
3. 비밀값 옮기기
   - `vercel env pull .env.vercel-prod` (git 제외 파일)
   - `wrangler secret put`: `GEMINI_API_KEY`, `ADMIN_PASSWORD`, `ADMIN_SESSION_SECRET`, `SGB_DATA_KEY`, `KV_REST_API_URL`, `KV_REST_API_TOKEN`
   - 일반 값: `GEMINI_MODEL`, `GEMINI_MODEL_FAST`, `SGB_PLAN=admin`, `SGB_COOKIE_SECURE=1`, `SGB_ALLOWED_ORIGINS`
   - **`SGB_JOB_BUDGET_SEC=180` 명시.** `VERCEL` 변수가 없으면 예산이 0(무제한)이 되는데, 컨테이너가 잠들거나 재시작되면 작업이 끊긴다. 끊어서 이어 가는 구조를 그대로 둔다.
   - `SGB_DATA_KEY`는 반드시 같은 값. 다르면 기존 데이터를 못 읽는다.
4. `wrangler deploy` → `saenggibu.mansejin.com`에서 확인
   - `/health`, 로그인, 학생 목록, 엑셀 내보내기, 학생 1명 일괄 작성(작업이 끝까지 가는지)
5. 전환
   - `sgb.mansejin.com`: A 레코드 삭제 → 같은 Worker에 커스텀 도메인 추가 (기존 북마크 유지)
   - tools-site redirect(`deploy/tools-site-admin/…`)는 주소가 그대로라 손대지 않아도 된다
   - GitHub `main` push 자동 배포: Workers Builds 연결 또는 GitHub Actions `wrangler deploy`
6. Vercel은 2주 그대로 두고, 문제 없으면 Git 연동을 끊는다. **프로젝트·Upstash 연동은 2단계 끝날 때까지 지우지 않는다** (Marketplace 연동을 지우면 Redis도 같이 사라질 수 있음).

### 2단계 — 저장소를 Cloudflare로 (Vercel 완전 정리)

Upstash가 Vercel 계정에 묶여 있어서, Vercel을 지우려면 데이터도 옮겨야 한다.

- 대상: **D1** (`saenggibu-db`, 테이블 `kv(key TEXT PRIMARY KEY, value TEXT)`, `dir(dir TEXT, name TEXT, PRIMARY KEY(dir, name))`)
- KV는 쓰지 않는다. 쓰기 반영이 최대 60초 늦어서 작업 리스·커서가 꼬인다.
- `datastore.py`에 D1 백엔드 추가 (REST `…/d1/database/{id}/query`, `httpx` 그대로). `exists`·`read_text`·`read_many`·`write_text`·`delete`·`list_files`·`delete_tree` 7개만 바꾸면 된다.
- `scripts/migrate-to-redis.py`처럼 Redis → D1 복사 스크립트. 값은 이미 암호화된 상태라 그대로 복사한다.
- 전환 직전 Redis 전체 백업(`.json`)을 관리자 PC `Backups/`에 둔다.
- 끝나면 Vercel 프로젝트·Upstash 삭제.

## 되돌리기

1단계 5번 전까지는 Vercel이 그대로 서비스한다. 전환 뒤 문제가 생기면 `sgb.mansejin.com`을 A `76.76.21.21`(프록시 끔)로 되돌린다. 저장소가 같아서 데이터는 갈라지지 않는다.

## 정할 것

- Workers Paid 가입 여부
- 최종 주소: `sgb.mansejin.com` 유지 + `saenggibu.mansejin.com` 병행, 또는 하나로 정리
