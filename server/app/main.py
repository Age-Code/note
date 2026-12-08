"""앱 조립: API 라우터 + (있으면) 빌드한 프런트 화면을 같은 주소에서 내준다."""
from __future__ import annotations

import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import ai, auth, calfeed, clip, comments, db, files, live, mailer, nbshare, sharing, sync, versions
from .config import Settings, load

log = logging.getLogger("note")


def create_app(settings: Settings | None = None) -> FastAPI:
    s = settings or load()
    db.init(s.database)
    app = FastAPI(title="note server", docs_url="/api/docs", openapi_url="/api/openapi.json", redoc_url=None)
    app.state.settings = s

    if s.cors_origins:
        app.add_middleware(
            CORSMiddleware, allow_origins=list(s.cors_origins), allow_methods=["*"], allow_headers=["authorization", "content-type"]
        )

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError):
        return JSONResponse({"detail": "요청 형식이 올바르지 않습니다.", "errors": exc.errors()[:5]}, status_code=422)

    @app.get("/api/health")
    def health():
        return {"app": "note", "ok": True, "signup": s.allow_signup, "mail": mailer.configured(s), "maxFileMb": s.max_file_mb, "ai": ai.enabled(s)}

    app.include_router(auth.router)
    app.include_router(sync.router)
    app.include_router(sharing.router)
    app.include_router(nbshare.router)
    app.include_router(versions.router)
    app.include_router(files.router)
    app.include_router(live.router)
    app.include_router(ai.router)
    app.include_router(clip.router)
    app.include_router(comments.router)
    app.include_router(calfeed.router)

    @app.api_route("/api/{rest:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"])
    def _unknown_api(rest: str):
        raise HTTPException(404, "없는 API입니다.")

    if s.static_dir and (s.static_dir / "index.html").is_file():
        root = s.static_dir.resolve()
        index = root / "index.html"

        @app.get("/{path:path}", include_in_schema=False)
        def _static(path: str):
            # 파일이 있으면 그 파일, 없으면 index.html (공유 링크 /?share=… 등은 화면이 처리)
            f = (root / path).resolve()
            if path and f.is_file() and root in f.parents:
                cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "no-cache"
                return FileResponse(f, headers={"cache-control": cache})
            return FileResponse(index, headers={"cache-control": "no-cache"})
    elif s.static_dir:
        log.warning("NOTE_STATIC_DIR=%s 에 index.html이 없어 화면은 내주지 않습니다 (API만 동작).", s.static_dir)

    if ai.enabled(s):
        log.info("AI 켜짐: %s (%s)", s.ai_provider, s.ai_model)
    else:
        log.info("AI 꺼짐: ANTHROPIC_API_KEY를 넣으면 AI 편집·검색·글자 인식이 켜집니다.")
    if not mailer.configured(s):
        log.warning("메일 서버(SMTP)가 설정되지 않았습니다. 확인·재설정 메일은 서버 로그에 링크로 남습니다.")
    return app




def get_app() -> FastAPI:
    """uvicorn --factory app.main:get_app"""
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    return create_app()
