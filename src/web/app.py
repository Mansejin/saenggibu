from __future__ import annotations

import os
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from src.saenggibu.config import ensure_data_dirs
from src.saenggibu.dev_seed import seed_dev_demo_student
from src.web.routes import router

ROOT = Path(__file__).resolve().parent.parent.parent
ADMIN_STATIC = ROOT / "web" / "admin"


def _allowed_origins() -> list[str]:
    raw = os.getenv(
        "SGB_ALLOWED_ORIGINS",
        "https://mansejin.com,https://www.mansejin.com,https://sgb.mansejin.com,http://localhost:8080,http://127.0.0.1:8080",
    )
    return [item.strip() for item in raw.split(",") if item.strip()]


def create_app() -> FastAPI:
    ensure_data_dirs()
    seed_dev_demo_student()

    app = FastAPI(title="생기부 작성 머신", docs_url=None, redoc_url=None)
    app.add_middleware(
        CORSMiddleware,
        allow_origins=_allowed_origins(),
        allow_credentials=True,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type"],
    )
    app.include_router(router)

    @app.middleware("http")
    async def cache_versioned_static(request: Request, call_next):
        response = await call_next(request)
        # 주소에 ?v= 가 붙은 정적 파일은 내용이 바뀌면 주소도 바뀌므로 오래 캐시한다.
        if request.url.path.startswith("/admin-static/") and request.query_params.get("v"):
            if response.status_code in (200, 304):
                response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        elif request.url.path in ("/admin/saenggibu", "/admin/guide", "/admin/changelog"):
            # 페이지는 매번 확인해서, 배포 뒤에 옛 화면이 남지 않게 한다.
            response.headers["Cache-Control"] = "no-cache"
        return response

    if ADMIN_STATIC.is_dir():
        app.mount("/admin-static", StaticFiles(directory=ADMIN_STATIC), name="admin-static")

        @app.get("/", include_in_schema=False)
        @app.get("/admin", include_in_schema=False)
        @app.get("/admin/", include_in_schema=False)
        def admin_root() -> RedirectResponse:
            return RedirectResponse("/admin/saenggibu", status_code=307)

        @app.get("/admin/saenggibu")
        def admin_page() -> FileResponse:
            return FileResponse(ADMIN_STATIC / "index.html")

        @app.get("/admin/changelog")
        def admin_changelog() -> FileResponse:
            return FileResponse(ADMIN_STATIC / "changelog.html")

        @app.get("/admin/guide")
        def admin_guide() -> FileResponse:
            return FileResponse(ADMIN_STATIC / "guide.html")

        privacy_doc = ROOT / "docs" / "privacy-policy.md"

        @app.get("/docs/privacy-policy.md")
        def privacy_policy() -> FileResponse:
            return FileResponse(privacy_doc, media_type="text/markdown; charset=utf-8")

    @app.get("/health")
    def health() -> dict[str, str]:
        return {"status": "ok"}

    return app


app = create_app()
