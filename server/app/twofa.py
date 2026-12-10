"""2단계 인증 (인증 앱의 6자리 코드, TOTP · RFC 6238).

GET  /api/auth/2fa                켜져 있는지, 남은 복구 코드 수
POST /api/auth/2fa/setup          {password | emailCode} 본인 확인 뒤 새 비밀 키(아직 꺼짐) → {secret, uri}  (uri를 QR로 찍거나 인증 앱에서 연다)
                                  (로그인이 남은 남의 기기·훔친 세션이 자기 인증 앱으로 2단계를 켜 주인을 내쫓지 못하게.
                                   비밀번호 없는 Google 계정은 POST /api/ai/account/email-code로 받은 메일 코드)
POST /api/auth/2fa/enable         {code} 맞으면 켜고 복구 코드 10개를 한 번만 보여 준다
POST /api/auth/2fa/disable        {code} 코드(또는 복구 코드)가 맞으면 끈다
POST /api/auth/login/2fa          {ticket, code} 로그인 2단계: 비밀번호·Google 로그인 뒤 받은 ticket과 코드로 세션을 받는다

켜 두면 비밀번호 로그인, Google 로그인, 비밀번호 재설정 뒤에 세션 대신 {twoFactor: true, ticket}을 준다(5분, 5번까지).
이미 로그인해 있던 기기는 그대로 둔다. 복구 코드는 해시만 저장하고 한 번 쓰면 사라진다. 같은 코드를 두 번 쓰지 못하게 마지막 시간 칸을 기억한다.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import sqlite3
import struct
import time
import urllib.parse

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import db
from .config import Settings
from .deps import RateLimiter, User, client_ip, conn, current_user, settings
from .security import new_token, now_ms, token_hash

router = APIRouter(prefix="/api/auth")

STEP = 30
DIGITS = 6
TICKET_TTL = 5 * 60_000
TICKET_TRIES = 5
ISSUER = "note"
code_ip = RateLimiter(30, 15 * 60)
# 로그인 2단계에서 틀린 횟수를 계정마다도 센다: 비밀번호를 아는 사람이 IP를 바꿔 가며 표를 새로 받아 코드를 맞히지 못하게
code_user = RateLimiter(10, 15 * 60)


# ───── TOTP ─────


def new_secret() -> str:
    return base64.b32encode(secrets.token_bytes(20)).decode().rstrip("=")


def _key(secret: str) -> bytes:
    return base64.b32decode(secret + "=" * (-len(secret) % 8), casefold=True)


def totp(secret: str, step: int) -> str:
    mac = hmac.new(_key(secret), struct.pack(">Q", step), hashlib.sha1).digest()
    off = mac[-1] & 0x0F
    n = (struct.unpack(">I", mac[off : off + 4])[0] & 0x7FFFFFFF) % 10**DIGITS
    return str(n).zfill(DIGITS)


def match_step(secret: str, code: str, now: float | None = None, window: int = 1) -> int | None:
    """맞는 시간 칸 번호 (앞뒤 30초 허용) 또는 None"""
    code = "".join(ch for ch in code if ch.isdigit())
    if len(code) != DIGITS:
        return None
    cur = int((time.time() if now is None else now) // STEP)
    for st in range(cur - window, cur + window + 1):
        if hmac.compare_digest(totp(secret, st), code):
            return st
    return None


def otpauth_uri(secret: str, email: str) -> str:
    label = urllib.parse.quote(f"{ISSUER}:{email}", safe=":")
    return f"otpauth://totp/{label}?secret={secret}&issuer={ISSUER}&algorithm=SHA1&digits={DIGITS}&period={STEP}"


def _recovery_codes() -> list[str]:
    alphabet = "abcdefghjkmnpqrstuvwxyz23456789"
    return ["-".join("".join(secrets.choice(alphabet) for _ in range(4)) for _ in range(2)) for _ in range(10)]


def _norm_recovery(code: str) -> str:
    c = "".join(ch for ch in code.lower() if ch.isalnum())
    return f"{c[:4]}-{c[4:]}" if len(c) == 8 else code.strip().lower()


# ───── 저장 ─────


def _row(c: sqlite3.Connection, uid: str) -> sqlite3.Row | None:
    return c.execute("select * from user_totp where user_id = ?", (uid,)).fetchone()


def enabled(c: sqlite3.Connection, uid: str) -> bool:
    r = _row(c, uid)
    return r is not None and r["enabled_at"] is not None


def _check_code(c: sqlite3.Connection, r: sqlite3.Row, code: str) -> bool:
    """TOTP(같은 칸 재사용 막음) 또는 복구 코드(한 번 쓰면 지움). 쓰기 트랜잭션 안에서 부른다."""
    st = match_step(r["secret"], code)
    if st is not None:
        if r["last_step"] is not None and st <= r["last_step"]:
            return False
        c.execute("update user_totp set last_step = ? where user_id = ?", (st, r["user_id"]))
        return True
    hashes: list[str] = json.loads(r["recovery"] or "[]")
    h = hashlib.sha256(_norm_recovery(code).encode()).hexdigest()
    if h in hashes:
        hashes.remove(h)
        c.execute("update user_totp set recovery = ? where user_id = ?", (json.dumps(hashes), r["user_id"]))
        return True
    return False


def challenge(c: sqlite3.Connection, uid: str) -> dict:
    """로그인 1단계 통과 → 2단계 표 (쓰기 트랜잭션 안에서)"""
    ticket = new_token()
    t = now_ms()
    c.execute("delete from twofa_tickets where expires_at < ?", (t,))
    c.execute("insert into twofa_tickets (ticket_hash, user_id, expires_at, tries) values (?, ?, ?, 0)", (token_hash(ticket), uid, t + TICKET_TTL))
    return {"twoFactor": True, "ticket": ticket}


def login_result(c: sqlite3.Connection, s: Settings, row: sqlite3.Row) -> dict:
    """비밀번호·Google·재설정 로그인의 끝: 2단계 인증이 켜져 있으면 표, 아니면 세션 (쓰기 트랜잭션 안에서)"""
    from .auth import session_out, start_session

    if enabled(c, row["id"]):
        return challenge(c, row["id"])
    return session_out(start_session(c, s, row["id"]), row)


# ───── API ─────


class CodeIn(BaseModel):
    code: str


class Reauth(BaseModel):
    """켜기 전 본인 확인 (aikeys.Reauth와 같은 모양)"""

    password: str = Field("", max_length=200)
    emailCode: str = Field("", max_length=12)


class TicketIn(BaseModel):
    ticket: str
    code: str


@router.get("/2fa")
def status(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    from .aikeys import _has_password

    r = _row(c, user.id)
    on = r is not None and r["enabled_at"] is not None
    u = c.execute("select password_hash from users where id = ?", (user.id,)).fetchone()
    return {
        "enabled": on,
        "recoveryLeft": len(json.loads(r["recovery"] or "[]")) if on else 0,
        # 켜기 전 본인 확인에 비밀번호를 물을지(없으면 메일 코드)
        "hasPassword": bool(u and _has_password(u)),
    }


@router.post("/2fa/setup")
def setup(body: Reauth | None = None, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    from .aikeys import Reauth as _R, reauth

    secret = new_secret()
    with db.write(c):
        if enabled(c, user.id):
            raise HTTPException(409, "이미 2단계 인증이 켜져 있습니다.")
        reauth(c, user, _R.model_validate((body or Reauth()).model_dump()))
        c.execute(
            "insert into user_totp (user_id, secret, enabled_at, recovery, last_step) values (?, ?, null, '[]', null) "
            "on conflict (user_id) do update set secret = excluded.secret, enabled_at = null, recovery = '[]', last_step = null",
            (user.id, secret),
        )
    return {"secret": secret, "uri": otpauth_uri(secret, user.email)}


@router.post("/2fa/enable")
def enable(body: CodeIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if s.rate_limit:
        code_ip.check(client_ip(request), f"u:{user.id}")
    with db.write(c):
        r = _row(c, user.id)
        if r is None:
            raise HTTPException(400, "먼저 2단계 인증 설정을 시작하세요.")
        if r["enabled_at"] is not None:
            raise HTTPException(409, "이미 2단계 인증이 켜져 있습니다.")
        st = match_step(r["secret"], body.code)
        if st is None:
            raise HTTPException(400, "코드가 맞지 않습니다. 인증 앱의 지금 코드를 넣어 주세요(휴대폰 시각이 맞는지도 확인).")
        codes = _recovery_codes()
        c.execute(
            "update user_totp set enabled_at = ?, last_step = ?, recovery = ? where user_id = ?",
            (now_ms(), st, json.dumps([hashlib.sha256(x.encode()).hexdigest() for x in codes]), user.id),
        )
    return {"enabled": True, "recoveryCodes": codes}


@router.post("/2fa/disable")
def disable(body: CodeIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if s.rate_limit:
        code_ip.check(client_ip(request), f"u:{user.id}")
    with db.write(c):
        r = _row(c, user.id)
        if r is None or r["enabled_at"] is None:
            c.execute("delete from user_totp where user_id = ?", (user.id,))
            return {"enabled": False}
        if not _check_code(c, r, body.code):
            raise HTTPException(400, "코드가 맞지 않습니다.")
        c.execute("delete from user_totp where user_id = ?", (user.id,))
    return {"enabled": False}


@router.post("/login/2fa")
def login_2fa(body: TicketIn, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    from .auth import session_out, start_session

    if s.rate_limit:
        code_ip.check(client_ip(request))
    with db.write(c):
        t = c.execute("select * from twofa_tickets where ticket_hash = ?", (token_hash(body.ticket),)).fetchone()
        if t is None or t["expires_at"] < now_ms() or t["tries"] >= TICKET_TRIES:
            if t is not None:
                c.execute("delete from twofa_tickets where ticket_hash = ?", (t["ticket_hash"],))
            raise HTTPException(401, "로그인 시간이 지났거나 너무 많이 틀렸습니다. 처음부터 다시 로그인하세요.")
        if s.rate_limit and code_user.blocked(t["user_id"]):
            raise HTTPException(429, "2단계 인증 코드를 너무 많이 틀렸습니다. 15분 뒤 다시 시도하세요.")
        r = _row(c, t["user_id"])
        if r is None or r["enabled_at"] is None:
            ok = True  # 그 사이 2단계 인증을 껐음
        else:
            ok = _check_code(c, r, body.code)
        if not ok:
            code_user.hit(t["user_id"])
            c.execute("update twofa_tickets set tries = tries + 1 where ticket_hash = ?", (t["ticket_hash"],))
            left = TICKET_TRIES - t["tries"] - 1
            raise_after = HTTPException(400, f"코드가 맞지 않습니다. {left}번 더 할 수 있습니다." if left > 0 else "너무 많이 틀렸습니다. 처음부터 다시 로그인하세요.")
        else:
            c.execute("delete from twofa_tickets where ticket_hash = ?", (t["ticket_hash"],))
            row = c.execute("select * from users where id = ?", (t["user_id"],)).fetchone()
            out = session_out(start_session(c, s, row["id"]), row)
    if not ok:
        raise raise_after
    return out
