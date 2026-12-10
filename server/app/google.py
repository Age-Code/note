"""Google 로그인 (OAuth 2.0 인증 코드 + PKCE, 서버가 Google과 직접 주고받는 '웹 애플리케이션' 클라이언트)

흐름
- 웹: 화면이 /api/auth/google/start 로 이동 → Google → /api/auth/google/callback → 일회용 로그인 코드를
  HttpOnly 쿠키에 넣고 /?google=done 으로 돌려보냄 → 화면이 POST /api/auth/google/finish 로 세션을 받는다.
  state도 같은 브라우저의 쿠키와 맞춰 보므로, 남이 만든 링크로 남의 계정에 로그인되는(로그인 CSRF) 일이 없다.
- 데스크톱·휴대폰 앱: 앱이 비밀(secret)을 만들고 sha256(secret)을 ?app= 으로 붙여 기본 브라우저에서 start를 연다.
  Google 로그인 뒤 브라우저에 '앱에 보이는 코드와 같은지' 확인 화면이 뜨고, 사용자가 확인하면 앱이
  POST /api/auth/google/poll {secret} 으로 세션을 받는다. 앱마다 리디렉션 주소(딥 링크)를 따로 등록할 필요가 없다.

계정 연결: Google이 확인한 이메일과 같은 계정이 있으면 그 계정에 연결한다. 그 계정이 이메일 확인 전이었다면
남이 미리 내 이메일로 가입해 둔 것일 수 있으므로 비밀번호와 다른 기기 로그인을 지운다(비밀번호는 재설정으로 다시 정할 수 있다).
"""
from __future__ import annotations

import base64
import hashlib
import html
import json
import logging
import secrets
import sqlite3
import urllib.error
import urllib.parse
import urllib.request
import uuid

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse, RedirectResponse
from pydantic import BaseModel

from . import db, twofa
from .config import Settings
from .deps import RateLimiter, client_ip, conn, settings
from .security import new_token, now_ms, token_hash

log = logging.getLogger("note.google")
router = APIRouter(prefix="/api/auth/google")

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
ISSUERS = ("https://accounts.google.com", "accounts.google.com")
STATE_TTL = 10 * 60_000
WEB_CODE_TTL = 2 * 60_000
APP_GRANT_TTL = 10 * 60_000
STATE_COOKIE = "note_g_state"
LOGIN_COOKIE = "note_g_login"
COOKIE_PATH = "/api/auth/google"
NO_PASSWORD = "!"  # verify_password가 항상 거짓으로 보는 값

start_ip = RateLimiter(60, 15 * 60)
poll_ip = RateLimiter(1200, 15 * 60)

# 확인·오류 화면(서버가 그리는 작은 HTML)에만 쓰는 정책: 스크립트 없음, 폼은 이 서버로만
PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"


def enabled(s: Settings) -> bool:
    return bool(s.google_client_id and s.google_client_secret)


def base_url(request: Request, s: Settings) -> str:
    return s.public_url or str(request.base_url).rstrip("/")


def redirect_uri(request: Request, s: Settings) -> str:
    return f"{base_url(request, s)}/api/auth/google/callback"


def app_code(app_hash: str) -> str:
    """앱 화면과 브라우저 확인 화면에 똑같이 보이는 4글자 (앱: sha256(secret) 앞 4글자를 대문자로)"""
    return app_hash[:4].upper()


def _secure(request: Request, s: Settings) -> bool:
    return base_url(request, s).startswith("https://")


def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    doc = f"""<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)} · note</title><style>
body{{margin:0;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f4f4f2;color:#222;display:flex;min-height:100vh;align-items:center;justify-content:center}}
main{{background:#fff;border-radius:14px;box-shadow:0 4px 24px #0001;padding:32px 28px;max-width:380px;width:calc(100% - 32px);text-align:center}}
h1{{font-size:20px;margin:0 0 12px}}p{{margin:8px 0;color:#555}}.code{{font:700 30px/1.2 ui-monospace,Menlo,monospace;letter-spacing:6px;color:#111;margin:16px 0}}
button{{margin-top:14px;height:42px;width:100%;border:0;border-radius:21px;background:#f06a3c;color:#fff;font-size:15px;font-weight:600;cursor:pointer}}
@media (prefers-color-scheme:dark){{body{{background:#1b1b1b;color:#eee}}main{{background:#262626}}p{{color:#aaa}}.code{{color:#fff}}}}
</style></head><body><main><h1>{html.escape(title)}</h1>{body}</main></body></html>"""
    return HTMLResponse(doc, status_code=status, headers={"content-security-policy": PAGE_CSP, "cache-control": "no-store"})


def _b64url(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def _jwt_claims(id_token: str) -> dict:
    # Google 토큰 주소에서 TLS로 직접 받은 id_token이므로 서명 검증 없이 내용을 읽어도 된다(Google 문서).
    # 그래도 발급자·대상(aud)은 확인한다.
    try:
        payload = id_token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
    except (IndexError, ValueError):
        raise ValueError("id_token을 읽지 못했습니다")


def exchange_code(s: Settings, code: str, verifier: str, redirect: str) -> dict:
    """인증 코드를 Google 토큰 주소에서 바꿔 id_token의 내용(claims)을 돌려준다. 테스트에서 바꿔 끼운다."""
    data = urllib.parse.urlencode(
        {
            "code": code,
            "client_id": s.google_client_id,
            "client_secret": s.google_client_secret,
            "redirect_uri": redirect,
            "grant_type": "authorization_code",
            "code_verifier": verifier,
        }
    ).encode()
    req = urllib.request.Request(TOKEN_URL, data=data, headers={"content-type": "application/x-www-form-urlencoded"})
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            body = json.loads(r.read())
    except urllib.error.HTTPError as e:
        log.warning("Google 토큰 교환 실패 %s: %s", e.code, e.read()[:300])
        raise ValueError("Google이 로그인 코드를 받아 주지 않았습니다")
    except (urllib.error.URLError, TimeoutError, ValueError) as e:
        log.warning("Google 토큰 주소에 연결하지 못함: %s", e)
        raise ValueError("Google에 연결하지 못했습니다")
    return _jwt_claims(body.get("id_token", ""))


def _cleanup(c: sqlite3.Connection) -> None:
    t = now_ms()
    c.execute("delete from oauth_states where expires_at < ?", (t,))
    c.execute("delete from oauth_grants where expires_at < ?", (t,))


# ───── 시작 ─────


@router.get("/start")
def start(request: Request, app: str = "", c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not enabled(s):
        return _page("Google 로그인이 꺼져 있습니다", "<p>서버에 Google 로그인 설정(GOOGLE_CLIENT_ID·GOOGLE_CLIENT_SECRET)이 없습니다.</p>", 404)
    if app and (len(app) != 64 or any(ch not in "0123456789abcdef" for ch in app)):
        raise HTTPException(422, "요청 형식이 올바르지 않습니다.")
    if s.rate_limit:
        start_ip.check(client_ip(request))
    state = new_token()
    verifier = secrets.token_urlsafe(48)
    with db.write(c):
        _cleanup(c)
        c.execute(
            "insert into oauth_states (state_hash, verifier, app_hash, expires_at) values (?, ?, ?, ?)",
            (token_hash(state), verifier, app or None, now_ms() + STATE_TTL),
        )
        if app:
            # 앱이 기다리는 자리. 이미 있으면(다시 누름) 그대로 둔다.
            c.execute(
                "insert or ignore into oauth_grants (key_hash, status, expires_at) values (?, 'pending', ?)",
                (app, now_ms() + APP_GRANT_TTL),
            )
    q = urllib.parse.urlencode(
        {
            "client_id": s.google_client_id,
            "redirect_uri": redirect_uri(request, s),
            "response_type": "code",
            "scope": "openid email profile",
            "state": state,
            "code_challenge": _b64url(hashlib.sha256(verifier.encode()).digest()),
            "code_challenge_method": "S256",
            "prompt": "select_account",
        }
    )
    res = RedirectResponse(f"{AUTH_URL}?{q}", status_code=302)
    if not app:
        res.set_cookie(STATE_COOKIE, state, max_age=STATE_TTL // 1000, path=COOKIE_PATH, httponly=True, samesite="lax", secure=_secure(request, s))
    return res


# ───── Google에서 돌아옴 ─────


class LoginError(Exception):
    pass


def resolve_user(c: sqlite3.Connection, s: Settings, claims: dict) -> str:
    """Google 계정(sub·확인된 이메일)에 맞는 note 계정 id. 없으면 만든다(가입이 열려 있을 때)."""
    sub = str(claims.get("sub") or "")
    email = str(claims.get("email") or "").strip().lower()
    if not sub or not email:
        raise LoginError("Google 계정 정보를 받지 못했습니다.")
    if claims.get("email_verified") not in (True, "true"):
        raise LoginError("Google에서 확인되지 않은 이메일입니다. Google 계정의 이메일을 먼저 확인하세요.")
    t = now_ms()
    row = c.execute("select id from users where google_sub = ?", (sub,)).fetchone()
    if row:
        return row["id"]
    row = c.execute("select id, email_confirmed_at, google_sub from users where email = ?", (email,)).fetchone()
    if row:
        if row["google_sub"]:
            raise LoginError("이 이메일의 note 계정은 이미 다른 Google 계정과 연결되어 있습니다.")
        if row["email_confirmed_at"] is None:
            # 이메일 확인 전 계정: 남이 먼저 내 이메일로 가입해 둔 것일 수 있어 비밀번호·로그인을 지운다
            # (로그인뿐 아니라 그 사람이 만들어 둔 외부 연결 토큰·2단계 인증·공유도 모두 끊는다)
            from .auth import revoke_unverified

            c.execute("update users set password_hash = ? where id = ?", (NO_PASSWORD, row["id"]))
            revoke_unverified(c, row["id"])
        c.execute(
            "update users set google_sub = ?, email_confirmed_at = coalesce(email_confirmed_at, ?) where id = ?",
            (sub, t, row["id"]),
        )
        return row["id"]
    if not s.allow_signup:
        raise LoginError("지금은 새 가입을 받지 않습니다. 이미 가입한 이메일의 Google 계정으로 로그인하세요.")
    uid = str(uuid.uuid4())
    c.execute(
        "insert into users (id, email, password_hash, email_confirmed_at, created_at, google_sub) values (?, ?, ?, ?, ?, ?)",
        (uid, email, NO_PASSWORD, t, t, sub),
    )
    c.execute("insert into sync_accounts (user_id) values (?)", (uid,))
    return uid


def _web_error(request: Request, s: Settings, msg: str) -> RedirectResponse:
    res = RedirectResponse(f"{base_url(request, s)}/?" + urllib.parse.urlencode({"google_error": msg}), status_code=302)
    res.delete_cookie(STATE_COOKIE, path=COOKIE_PATH)
    return res


@router.get("/callback")
def callback(
    request: Request,
    state: str = "",
    code: str = "",
    error: str = "",
    c: sqlite3.Connection = Depends(conn),
    s: Settings = Depends(settings),
):
    if not enabled(s):
        raise HTTPException(404, "Google 로그인이 꺼져 있습니다.")
    with db.write(c):
        row = c.execute("select * from oauth_states where state_hash = ?", (token_hash(state),)).fetchone() if state else None
        if row:
            c.execute("delete from oauth_states where state_hash = ?", (row["state_hash"],))
    if row is None or row["expires_at"] < now_ms():
        return _page("로그인 시간이 지났습니다", "<p>처음부터 다시 Google 로그인을 눌러 주세요.</p>", 400)
    app_hash = row["app_hash"]

    def fail(msg: str):
        if app_hash:
            with db.write(c):
                c.execute("update oauth_grants set status = 'error', error = ? where key_hash = ? and status = 'pending'", (msg, app_hash))
            return _page("로그인하지 못했습니다", f"<p>{html.escape(msg)}</p><p>앱으로 돌아가 다시 시도하세요.</p>", 400)
        return _web_error(request, s, msg)

    if not app_hash and not secrets.compare_digest(request.cookies.get(STATE_COOKIE, ""), state):
        # 로그인을 시작한 브라우저가 아님 (남이 보낸 링크 등)
        return _page("로그인하지 못했습니다", "<p>로그인을 시작한 브라우저에서만 이어 갈 수 있습니다. 다시 시도하세요.</p>", 400)
    if error or not code:
        return fail("Google 로그인을 취소했습니다." if error == "access_denied" else "Google 로그인이 끝나지 않았습니다.")
    try:
        claims = exchange_code(s, code, row["verifier"], redirect_uri(request, s))
        if claims.get("aud") != s.google_client_id or claims.get("iss") not in ISSUERS:
            raise ValueError("다른 앱에 발급된 Google 로그인입니다")
    except ValueError as e:
        return fail(f"{e}. 잠시 뒤 다시 시도하세요.")
    try:
        with db.write(c):
            uid = resolve_user(c, s, claims)
            if app_hash:
                ticket = new_token()
                c.execute(
                    "update oauth_grants set user_id = ?, ticket_hash = ? where key_hash = ? and status = 'pending'",
                    (uid, token_hash(ticket), app_hash),
                )
            else:
                login = new_token()
                c.execute(
                    "insert into oauth_grants (key_hash, user_id, status, expires_at) values (?, ?, 'approved', ?)",
                    (token_hash(login), uid, now_ms() + WEB_CODE_TTL),
                )
    except LoginError as e:
        return fail(str(e))

    if app_hash:
        email = html.escape(str(claims.get("email", "")))
        return _page(
            "앱에 로그인할까요?",
            f"<p><b>{email}</b> 계정으로 note 앱에 로그인합니다.</p>"
            f"<p>앱 화면에 보이는 코드가 아래와 같을 때만 누르세요.</p><div class=code>{app_code(app_hash)}</div>"
            f"<form method=post action=\"{COOKIE_PATH}/approve\"><input type=hidden name=ticket value=\"{ticket}\">"
            "<button type=submit>네, 로그인합니다</button></form>",
        )
    res = RedirectResponse(f"{base_url(request, s)}/?google=done", status_code=302)
    res.delete_cookie(STATE_COOKIE, path=COOKIE_PATH)
    res.set_cookie(LOGIN_COOKIE, login, max_age=WEB_CODE_TTL // 1000, path=COOKIE_PATH, httponly=True, samesite="strict", secure=_secure(request, s))
    return res


@router.post("/approve")
async def approve(request: Request, c: sqlite3.Connection = Depends(conn)):
    # python-multipart 없이 읽도록 폼 본문을 직접 푼다 (값은 ticket 하나)
    raw = (await request.body())[:2048].decode("ascii", "ignore")
    ticket = urllib.parse.parse_qs(raw).get("ticket", [""])[0]

    def use() -> int:
        with db.write(c):
            return c.execute(
                "update oauth_grants set status = 'approved', ticket_hash = null where ticket_hash = ? and status = 'pending' and expires_at >= ?",
                (token_hash(ticket), now_ms()),
            ).rowcount

    # DB 쓰기(다른 쓰기를 기다릴 수 있음)는 이벤트 루프 밖에서: 기다리는 동안 서버 전체가 멈추지 않게
    n = await run_in_threadpool(use) if ticket else 0
    if not n:
        return _page("로그인 시간이 지났습니다", "<p>앱에서 다시 Google 로그인을 눌러 주세요.</p>", 400)
    return _page("로그인했습니다", "<p>이제 note 앱으로 돌아가세요. 이 창은 닫아도 됩니다.</p>")


# ───── 세션 받기 ─────


def _take_grant(c: sqlite3.Connection, s: Settings, key_hash: str) -> dict | None:
    with db.write(c):
        g = c.execute("select * from oauth_grants where key_hash = ?", (key_hash,)).fetchone()
        if g is None:
            return None  # 앱: 브라우저가 아직 시작 주소를 열지 않음
        if g["expires_at"] < now_ms():
            raise HTTPException(400, "로그인 시간이 지났습니다. Google 로그인을 다시 눌러 주세요.")
        if g["status"] == "pending":
            return None
        c.execute("delete from oauth_grants where key_hash = ?", (key_hash,))
        if g["status"] == "error":
            raise HTTPException(400, g["error"] or "Google 로그인에 실패했습니다.")
        row = c.execute("select * from users where id = ?", (g["user_id"],)).fetchone()
        return twofa.login_result(c, s, row)


@router.post("/finish")
def finish(request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    """웹: 콜백이 남긴 쿠키(일회용 로그인 코드)로 세션을 받는다"""
    login = request.cookies.get(LOGIN_COOKIE, "")
    if not login:
        raise HTTPException(400, "로그인 시간이 지났습니다. Google 로그인을 다시 눌러 주세요.")
    out = _take_grant(c, s, token_hash(login)) if login else None
    if out is None:
        raise HTTPException(400, "로그인이 끝나지 않았습니다.")
    res = JSONResponse(out, headers={"cache-control": "no-store"})
    res.delete_cookie(LOGIN_COOKIE, path=COOKIE_PATH)
    return res


class PollIn(BaseModel):
    secret: str


@router.post("/poll")
def poll(body: PollIn, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    """앱: 브라우저에서 로그인·확인이 끝났는지 묻는다. 끝나면 세션, 아직이면 {pending: true}"""
    if s.rate_limit:
        poll_ip.check(client_ip(request))
    if not (32 <= len(body.secret) <= 128):
        raise HTTPException(422, "요청 형식이 올바르지 않습니다.")
    out = _take_grant(c, s, hashlib.sha256(body.secret.encode()).hexdigest())
    return out if out is not None else {"pending": True}
