"""계정: 가입, 로그인, 로그아웃, 이메일 확인, 비밀번호 재설정

로그인하면 무작위 세션 토큰을 돌려주고, 클라이언트는 Authorization: Bearer <토큰>으로 보낸다.
서버에는 토큰의 해시만 저장하므로 DB가 새어도 토큰을 쓸 수 없고, 로그아웃하면 바로 끊긴다.
"""
from __future__ import annotations

import re
import sqlite3
import uuid

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel

from . import db, mailer, twofa
from .config import Settings
from .deps import DAY_MS, RateLimiter, User, client_ip, conn, current_user, settings
from .security import DUMMY_HASH, hash_password, new_token, now_ms, token_hash, verify_password

router = APIRouter(prefix="/api/auth")

PASSWORD_MIN, PASSWORD_MAX = 8, 64  # 새로 정하는 비밀번호만 본다(로그인은 길이를 따지지 않아 옛 6~7자 계정도 그대로 들어옴)
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
# 새로 가입할 때는 더 엄격하게: 꺾쇠·따옴표·쉼표·세미콜론·제어 문자는 메일 머리글이나 화면에서 말썽이 되므로 받지 않는다
# (이미 있는 계정의 로그인·재설정은 위 느슨한 형식 그대로라 막히지 않는다)
SIGNUP_EMAIL_RE = re.compile(r"^[^@\s<>,;\"`()\[\]\\\x00-\x1f\x7f]+@[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]*[a-z0-9\u00a1-\uffff])?(?:\.[a-z0-9\u00a1-\uffff](?:[a-z0-9\u00a1-\uffff-]*[a-z0-9\u00a1-\uffff])?)+$")
# 보이지 않는 글자·글자 방향 바꾸기(U+202E 등): 공유 창·메일에서 다른 주소처럼 보이게 꾸밀 수 있다 (가입만 막는다)
INVISIBLE_RE = re.compile("[\u00ad\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\ufff9-\ufffb]")
CONFIRM_TTL = 3 * DAY_MS
RESET_TTL = 3_600_000

login_ip = RateLimiter(30, 15 * 60)
login_email = RateLimiter(10, 15 * 60)
mail_limit = RateLimiter(3, 60 * 60)
signup_ip = RateLimiter(10, 60 * 60)


def reset_limits() -> None:
    from .deps import ALL_LIMITERS

    for r in ALL_LIMITERS:
        r.reset()


class Credentials(BaseModel):
    email: str
    password: str


class EmailIn(BaseModel):
    email: str


class TokenIn(BaseModel):
    token: str


class NewPassword(BaseModel):
    token: str
    password: str


def norm_email(e: str) -> str:
    e = e.strip().lower()
    if len(e) < 3 or len(e) > 320 or not EMAIL_RE.match(e):
        raise HTTPException(422, "이메일 주소 형식을 확인하세요.")
    return e


def check_password(p: str) -> None:
    if not (PASSWORD_MIN <= len(p) <= PASSWORD_MAX):
        raise HTTPException(422, f"비밀번호는 {PASSWORD_MIN}~{PASSWORD_MAX}자로 정해 주세요.")


def start_session(c: sqlite3.Connection, s: Settings, user_id: str) -> str:
    token = new_token()
    t = now_ms()
    c.execute(
        "insert into sessions (token_hash, user_id, created_at, expires_at, last_used_at) values (?, ?, ?, ?, ?)",
        (token_hash(token), user_id, t, t + s.session_days * DAY_MS, t),
    )
    # 오래된 세션 정리
    c.execute("delete from sessions where user_id = ? and expires_at < ?", (user_id, t))
    return token


def session_out(token: str, row: sqlite3.Row) -> dict:
    return {"token": token, "user": {"id": row["id"], "email": row["email"], "emailConfirmed": row["email_confirmed_at"] is not None}}


def app_url(request: Request, s: Settings) -> str:
    if s.public_url:
        return s.public_url
    if mailer.configured(s):
        # 요청 주소(Host)는 위조할 수 있어, 그대로 메일 링크에 넣으면 토큰이 남의 사이트로 샐 수 있다
        raise HTTPException(503, "서버 주소(NOTE_PUBLIC_URL)가 설정되지 않아 메일을 보낼 수 없습니다. 관리자에게 알려 주세요.")
    return str(request.base_url).rstrip("/")


def revoke_unverified(c: sqlite3.Connection, uid: str) -> None:
    """이메일 확인 전 계정을 진짜 주인이 되찾을 때(Google 로그인 연결·비밀번호 재설정) 부른다. 쓰기 트랜잭션 안에서.

    남이 내 이메일로 먼저 가입해 두고 남겨 둔 '뒷문'을 모두 없앤다: 로그인·외부 AI 연결 토큰·2단계 인증(남이 켠 것이면
    주인이 잠긴다)·AI 키·캘린더 구독 주소·캘린더 연결·메일로 넣기 주소, 그리고 그 계정이 남에게 열어 둔 공유
    (노트·노트북·공개 링크·스페이스 멤버). 노트 자체는 남긴다(주인이 확인 전에 쓴 것일 수 있으므로).
    """
    from . import aikeys

    for sql in (
        "delete from sessions where user_id = ?",
        "delete from api_tokens where user_id = ?",
        "delete from user_totp where user_id = ?",
        "delete from twofa_tickets where user_id = ?",
        "delete from cal_feeds where user_id = ?",
        "delete from cal_accounts where user_id = ?",
        "delete from cal_states where user_id = ?",
        "delete from mailin_codes where user_id = ?",
        "delete from note_shares where owner_id = ?",
        "delete from note_links where owner_id = ?",
        "delete from notebook_shares where owner_id = ?",
        "delete from space_members where space_id in (select id from spaces where owner_id = ?)",
        "delete from email_tokens where user_id = ?",
    ):
        c.execute(sql, (uid,))
    aikeys.forget(c, uid)


def make_email_token(c: sqlite3.Connection, user_id: str, purpose: str, ttl: int) -> str:
    token = new_token()
    c.execute("delete from email_tokens where user_id = ? and purpose = ?", (user_id, purpose))
    c.execute(
        "insert into email_tokens (token_hash, user_id, purpose, expires_at) values (?, ?, ?, ?)",
        (token_hash(token), user_id, purpose, now_ms() + ttl),
    )
    return token


def use_email_token(c: sqlite3.Connection, token: str, purpose: str) -> str:
    row = c.execute(
        "select user_id, expires_at, used_at from email_tokens where token_hash = ? and purpose = ?", (token_hash(token), purpose)
    ).fetchone()
    if row is None or row["used_at"] is not None or row["expires_at"] < now_ms():
        raise HTTPException(400, "링크가 만료되었거나 이미 사용되었습니다. 다시 요청하세요.")
    c.execute("update email_tokens set used_at = ? where token_hash = ?", (now_ms(), token_hash(token)))
    return row["user_id"]


def send_confirm(request: Request, s: Settings, email: str, token: str) -> None:
    url = f"{app_url(request, s)}/?confirm={token}"
    mailer.send(
        s,
        email,
        "note 이메일 확인",
        f"note 가입을 확인하려면 아래 링크를 여세요. 이 링크는 3일 동안 쓸 수 있습니다.\n\n{url}\n\n"
        "직접 가입하지 않았다면 이 메일은 무시해도 됩니다.",
    )


@router.post("/signup")
def signup(body: Credentials, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not s.allow_signup:
        raise HTTPException(403, "지금은 새 가입을 받지 않습니다.")
    email = norm_email(body.email)
    if not SIGNUP_EMAIL_RE.match(email) or INVISIBLE_RE.search(email):
        raise HTTPException(422, "이메일 주소 형식을 확인하세요.")
    check_password(body.password)
    if s.rate_limit:
        signup_ip.check(client_ip(request))
    if not s.auto_confirm:
        app_url(request, s)  # 메일 링크를 만들 수 없으면 가입 전에 알린다
    pw = hash_password(body.password)
    uid = str(uuid.uuid4())
    t = now_ms()
    with db.write(c):
        if c.execute("select 1 from users where email = ?", (email,)).fetchone():
            raise HTTPException(409, "이미 가입된 이메일입니다. 로그인하세요.")
        c.execute(
            "insert into users (id, email, password_hash, email_confirmed_at, created_at) values (?, ?, ?, ?, ?)",
            (uid, email, pw, t if s.auto_confirm else None, t),
        )
        c.execute("insert into sync_accounts (user_id) values (?)", (uid,))
        token = start_session(c, s, uid)
        confirm = None if s.auto_confirm else make_email_token(c, uid, "confirm", CONFIRM_TTL)
        row = c.execute("select * from users where id = ?", (uid,)).fetchone()
    if confirm:
        send_confirm(request, s, email, confirm)
    return session_out(token, row)


@router.post("/login")
def login(body: Credentials, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    email = body.email.strip().lower()
    ip = client_ip(request)
    if s.rate_limit and (login_ip.blocked(ip) or login_email.blocked(email)):
        raise HTTPException(429, "로그인 시도가 너무 잦습니다. 15분 뒤 다시 시도하세요.")
    row = c.execute("select * from users where email = ?", (email,)).fetchone()
    ok = verify_password(body.password, row["password_hash"] if row else DUMMY_HASH)
    if not row or not ok:
        login_ip.hit(ip)
        login_email.hit(email)
        raise HTTPException(401, "이메일 또는 비밀번호가 맞지 않습니다.")
    with db.write(c):
        return twofa.login_result(c, s, row)


@router.post("/logout")
def logout(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.write(c):
        c.execute("delete from sessions where token_hash = ?", (user.token_hash,))
    return {"ok": True}


@router.get("/me")
def me(user: User = Depends(current_user)):
    return user.public()


@router.post("/confirm")
def confirm(body: TokenIn, c: sqlite3.Connection = Depends(conn)):
    with db.write(c):
        uid = use_email_token(c, body.token, "confirm")
        c.execute("update users set email_confirmed_at = coalesce(email_confirmed_at, ?) where id = ?", (now_ms(), uid))
        email = c.execute("select email from users where id = ?", (uid,)).fetchone()["email"]
    return {"email": email}


@router.post("/confirm/resend")
def resend_confirm(request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if user.email_confirmed:
        return {"ok": True, "alreadyConfirmed": True}
    if s.rate_limit:
        mail_limit.check(f"confirm:{user.id}")
    app_url(request, s)
    with db.write(c):
        token = make_email_token(c, user.id, "confirm", CONFIRM_TTL)
    send_confirm(request, s, user.email, token)
    return {"ok": True}


@router.post("/reset")
def request_reset(body: EmailIn, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    email = norm_email(body.email)
    if s.rate_limit:
        mail_limit.check(f"reset:{email}", f"reset-ip:{client_ip(request)}")
    base = app_url(request, s)
    row = c.execute("select id from users where email = ?", (email,)).fetchone()
    # 가입 여부를 알려 주지 않도록 계정이 없어도 같은 답을 준다
    if row:
        with db.write(c):
            token = make_email_token(c, row["id"], "reset", RESET_TTL)
        mailer.send(
            s,
            email,
            "note 비밀번호 재설정",
            f"note 비밀번호를 새로 정하려면 아래 링크를 여세요. 이 링크는 1시간 동안 쓸 수 있습니다.\n\n{base}/?reset={token}\n\n"
            "요청하지 않았다면 이 메일은 무시해도 됩니다. 비밀번호는 바뀌지 않습니다.",
        )
    return {"ok": True}


@router.post("/reset/confirm")
def finish_reset(body: NewPassword, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    check_password(body.password)
    pw = hash_password(body.password)
    with db.write(c):
        uid = use_email_token(c, body.token, "reset")
        if c.execute("select email_confirmed_at from users where id = ?", (uid,)).fetchone()["email_confirmed_at"] is None:
            # 확인 전 계정을 메일로 되찾음: 먼저 가입해 둔 사람이 남긴 토큰·2단계 인증·공유를 모두 끊는다
            revoke_unverified(c, uid)
        # 메일을 받았으니 이메일도 확인된 것으로 본다. 다른 기기의 로그인과 외부 AI 연결 토큰은 모두 끊는다.
        c.execute("update users set password_hash = ?, email_confirmed_at = coalesce(email_confirmed_at, ?) where id = ?", (pw, now_ms(), uid))
        c.execute("delete from sessions where user_id = ?", (uid,))
        c.execute("delete from api_tokens where user_id = ?", (uid,))
        # 계정별 AI 키도 지운다 (계정을 빼앗겼을 수 있으므로 키는 주인이 다시 넣게)
        from . import aikeys

        aikeys.forget(c, uid)
        row = c.execute("select * from users where id = ?", (uid,)).fetchone()
        # 2단계 인증이 켜져 있으면 메일만으로는 들어오지 못하게 코드를 한 번 더 묻는다
        return twofa.login_result(c, s, row)
