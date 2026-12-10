"""앱 조립: API 라우터 + (있으면) 빌드한 프런트 화면을 같은 주소에서 내준다."""
from __future__ import annotations

import logging
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse

from . import ai, aikeys, assign, assistant, mailin, mcp, presence, auth, calfeed, calsync, linkpreview, clip, comments, db, files, google, live, mailer, mentions, nbshare, semantic, sendnote, spaces, twofa, sharing, sync, versions
from .config import Settings, load

log = logging.getLogger("note")

# 화면(웹 앱)에 붙이는 콘텐츠 보안 정책. 스크립트는 이 서버의 파일만 돌게 해서, 노트·댓글 속에 무엇이 들어와도
# 남의 스크립트가 로그인 정보(localStorage)를 읽지 못하게 한다. 노트 속 바깥 그림(https)은 그대로 보인다.
CSP = "; ".join([
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https: http:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    "frame-src 'self' blob:",
    # 첨부 PDF를 새 탭에서 열 때(blob: 문서는 이 정책을 물려받는다) 브라우저의 PDF 보기가 막히지 않게
    "object-src 'self' blob:",
    "worker-src 'self' blob:",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
])


class SecurityHeaders:
    """모든 응답에 보안 머리글을 붙인다 (순수 ASGI라 실시간 알림 스트림도 그대로 흐른다)."""

    def __init__(self, app, hsts: bool):
        self.app, self.hsts = app, hsts

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        is_api = scope.get("path", "").startswith("/api/")

        async def wrapped(message):
            if message["type"] == "http.response.start":
                headers = list(message.get("headers", []))
                have = {k.lower() for k, _ in headers}

                def add(k: bytes, v: str) -> None:
                    if k not in have:
                        headers.append((k, v.encode()))

                add(b"x-content-type-options", "nosniff")
                # 공유 링크(?share=…)·재설정 링크 토큰이 주소에 있으므로 다른 사이트로 주소를 넘기지 않는다
                add(b"referrer-policy", "no-referrer")
                add(b"x-frame-options", "DENY")
                add(b"permissions-policy", "camera=(self), microphone=(self), geolocation=(), payment=(), usb=()")
                if not is_api:
                    add(b"content-security-policy", CSP)
                if self.hsts:
                    add(b"strict-transport-security", "max-age=31536000")
                message["headers"] = headers
            await send(message)

        await self.app(scope, receive, wrapped)


def create_app(settings: Settings | None = None) -> FastAPI:
    s = settings or load()
    db.init(s.database)
    # API 문서 화면은 개발할 때만 (공개 서버(https)에서는 숨긴다: 바깥 CDN 스크립트를 쓰고 공격면만 넓힌다)
    dev = not s.public_url.startswith("https://")
    app = FastAPI(title="note server", docs_url="/api/docs" if dev else None, openapi_url="/api/openapi.json" if dev else None, redoc_url=None)
    app.state.settings = s
    app.add_middleware(SecurityHeaders, hsts=s.public_url.startswith("https://"))

    if s.cors_origins:
        app.add_middleware(
            CORSMiddleware, allow_origins=list(s.cors_origins), allow_methods=["*"], allow_headers=["authorization", "content-type"]
        )

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, exc: RequestValidationError):
        return JSONResponse({"detail": "요청 형식이 올바르지 않습니다.", "errors": exc.errors()[:5]}, status_code=422)

    @app.get("/api/health")
    def health():
        return {"app": "note", "ok": True, "signup": s.allow_signup, "mail": mailer.configured(s) or s.mail_outbox is not None, "maxFileMb": s.max_file_mb, "ai": ai.enabled(s), "aiUserKeys": s.ai_user_keys, "google": google.enabled(s), "calsync": {p: calsync.enabled(s, p) for p in calsync.PROVIDERS}, "mailin": mailin.enabled(s)}

    app.include_router(auth.router)
    app.include_router(google.router)
    app.include_router(sync.router)
    app.include_router(sharing.router)
    app.include_router(nbshare.router)
    app.include_router(versions.router)
    app.include_router(files.router)
    app.include_router(live.router)
    app.include_router(ai.router)
    app.include_router(aikeys.router)
    app.include_router(clip.router)
    app.include_router(comments.router)
    app.include_router(calfeed.router)
    app.include_router(mentions.router)
    app.include_router(twofa.router)
    app.include_router(sendnote.router)
    app.include_router(semantic.router)
    app.include_router(spaces.router)
    app.include_router(assign.router)
    app.include_router(calsync.router)
    app.include_router(linkpreview.router)
    app.include_router(assistant.router)
    app.include_router(mcp.router)
    app.include_router(mailin.router)
    app.include_router(presence.router)
    app.router.on_shutdown.append(calsync.start_background(s))
    app.router.on_shutdown.append(mailin.start_background(s))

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
                cache = "public, max-age=31536000, immutable" if path.startswith("assets/") else "public, max-age=86400" if path.startswith("vendor/") else "no-cache"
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
