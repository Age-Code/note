"""계정별 AI 키 (환경설정 → AI 기능).

각 계정이 자기 AI 키(Anthropic Claude · OpenAI · Google Gemini · OpenAI 호환 직접 주소)를 넣으면
그 계정의 AI 기능은 모두 그 키로, 그 사람 요금으로 돈다. 다른 계정은 절대 그 키를 쓰지 않는다.

GET  /api/ai/account                 키 정보(앞뒤 몇 글자만)·한도·사용량·최근 기록
PUT  /api/ai/account/key             키 저장·바꾸기 (비밀번호 + 2단계 코드 필요, 저장 전 실제로 확인)
POST /api/ai/account/key/delete      키 지우기 (비밀번호 + 2단계 코드 필요)
PUT  /api/ai/account/prefs           한도·AI 멈춤·자동 글자 인식 (한도를 올리거나 다시 켤 때만 비밀번호 필요)
POST /api/ai/account/email-code      비밀번호 없는 계정(Google 로그인)이 확인 코드를 메일로 받기

보안:
- 키는 AES-GCM으로 암호화해 DB에 둔다. 암호화 비밀 값은 DB 밖(NOTE_SECRET_KEY 또는 데이터 폴더의 ai-secret.key).
  암호문에는 계정 id를 묶어(AAD) 다른 계정 줄로 옮겨도 풀리지 않는다.
- 키는 어떤 응답·로그·오류·동기화·내보내기에도 나가지 않는다. 화면에는 앞 7자…뒤 4자만.
- 키를 넣고·바꾸고·지울 때마다 계정 메일로 알린다.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import logging
import os
import secrets
import sqlite3
import threading
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import ai, db, mailer, twofa
from .config import Settings
from .deps import RateLimiter, User, client_ip, conn, current_user, settings
from .security import now_ms, verify_password

log = logging.getLogger("note.aikeys")
router = APIRouter(prefix="/api/ai/account", tags=["ai"])

# 비밀번호·코드 확인 시도: 계정마다 15분에 10번
reauth_limit = RateLimiter(10, 900)
# 키 저장(실제 API로 확인하는 요청): 계정마다 15분에 10번
save_limit = RateLimiter(10, 900)
# 확인 코드 메일: 계정마다 15분에 3번
code_limit = RateLimiter(3, 900)

CODE_TTL = 10 * 60_000
CODE_TRIES = 5
# 메일 코드를 틀린 횟수 (DB 대신 메모리: 틀리면 트랜잭션이 되돌려져 DB의 tries는 남지 않으므로)
_code_fails: dict[str, int] = {}
_code_lock = threading.Lock()
MAX_KEY = 400

# ───────────────────────── 암호화 ─────────────────────────

_key_cache: dict[str, bytes] = {}
_key_lock = threading.Lock()


def _secret_file(s: Settings) -> Path:
    return Path(s.database).parent / "ai-secret.key"


def _master(s: Settings) -> bytes:
    """키를 암호화할 32바이트. NOTE_SECRET_KEY가 있으면 그것에서, 없으면 데이터 폴더의 파일(처음에 만듦)."""
    ident = s.secret_key or str(_secret_file(s))
    with _key_lock:
        if ident in _key_cache:
            return _key_cache[ident]
        if s.secret_key:
            raw = s.secret_key.encode()
        else:
            p = _secret_file(s)
            if not p.exists():
                p.parent.mkdir(parents=True, exist_ok=True)
                fd = os.open(p, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                with os.fdopen(fd, "w") as f:
                    f.write(secrets.token_urlsafe(48))
                log.info("AI 키 암호화용 비밀 값을 만들었습니다: %s (DB 백업과 따로 보관하세요)", p)
            raw = p.read_text().strip().encode()
        k = hashlib.sha256(b"note-ai-keys-v1\0" + raw).digest()
        _key_cache[ident] = k
        return k


def _aad(user_id: str) -> bytes:
    return f"note-ai-key:{user_id}".encode()


def encrypt(s: Settings, user_id: str, plain: str) -> str:
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    nonce = secrets.token_bytes(12)
    ct = AESGCM(_master(s)).encrypt(nonce, plain.encode(), _aad(user_id))
    return "v1:" + base64.b64encode(nonce + ct).decode()


def decrypt(s: Settings, user_id: str, blob: str) -> str | None:
    """못 풀면 None (비밀 값이 바뀌었거나 다른 계정의 암호문)"""
    if not blob:
        return ""
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM

    try:
        if not blob.startswith("v1:"):
            return None
        raw = base64.b64decode(blob[3:])
        return AESGCM(_master(s)).decrypt(raw[:12], raw[12:], _aad(user_id)).decode()
    except (InvalidTag, ValueError):
        return None


def hint(key: str) -> str:
    key = key.strip()
    if not key:
        return ""
    if len(key) <= 12:
        return "…" + key[-2:]
    return f"{key[:7]}…{key[-4:]}"


# ───────────────────────── 저장 ─────────────────────────


def load_key(c: sqlite3.Connection, s: Settings, user_id: str) -> dict | None:
    """이 계정의 키(풀어서). 서버 안에서만 쓴다 — 응답에 넣지 말 것."""
    row = c.execute("select * from ai_keys where user_id = ?", (user_id,)).fetchone()
    if row is None:
        return None
    if row["provider"] == ai.FREE:
        return {"provider": ai.FREE, "model": row["model"], "base_url": "", "key": "", "stt_model": "", "embed_model": ""}
    key = decrypt(s, user_id, row["key_enc"])
    if key is None:
        return {"broken": True}
    if row["provider"] not in ai.PROVIDERS:
        return {"broken": True}
    return {"provider": row["provider"], "model": row["model"], "base_url": row["base_url"], "key": key, "stt_model": row["stt_model"], "embed_model": row["embed_model"]}


PREF_DEFAULTS = {"paused": False, "dailyRequests": 100, "monthlyRequests": 1500, "monthlyTokens": 2_000_000, "autoOcr": False}


def get_prefs(c: sqlite3.Connection, user_id: str) -> dict:
    r = c.execute("select * from ai_prefs where user_id = ?", (user_id,)).fetchone()
    if r is None:
        return dict(PREF_DEFAULTS)
    return {"paused": bool(r["paused"]), "dailyRequests": r["daily_requests"], "monthlyRequests": r["monthly_requests"], "monthlyTokens": r["monthly_tokens"], "autoOcr": bool(r["auto_ocr"])}


def forget(c: sqlite3.Connection, user_id: str) -> None:
    """비밀번호 재설정 등: 키를 지운다 (쓰기 트랜잭션 안에서)"""
    c.execute("delete from ai_keys where user_id = ?", (user_id,))
    c.execute("delete from ai_reauth_codes where user_id = ?", (user_id,))


# ───────────────────────── 본인 다시 확인 ─────────────────────────


class Reauth(BaseModel):
    password: str = Field("", max_length=200)
    # 2단계 인증 코드(인증 앱 6자리 또는 복구 코드)
    code: str = Field("", max_length=40)
    # 비밀번호 없는 계정: 메일로 받은 6자리
    emailCode: str = Field("", max_length=12)


def _has_password(row: sqlite3.Row) -> bool:
    from .google import NO_PASSWORD

    return bool(row["password_hash"]) and row["password_hash"] != NO_PASSWORD


def reauth(c: sqlite3.Connection, user: User, body: Reauth, *, first_only: bool = False) -> None:
    """키를 만지는 사람이 계정 주인인지 다시 확인한다(로그인이 남아 있는 남의 기기·훔친 세션 막기). 쓰기 트랜잭션 안에서 부른다.
    first_only: 비밀번호(또는 메일 코드)만 보고 아무것도 쓰지 않는다 — 키를 실제로 확인하기 전에 먼저 거르는 용도."""
    if reauth_limit.blocked(user.id):
        raise HTTPException(429, "확인을 너무 많이 틀렸습니다. 15분 뒤 다시 시도하세요.")
    row = c.execute("select * from users where id = ?", (user.id,)).fetchone()
    if row is None:
        raise HTTPException(403, "계정을 찾지 못했습니다.")
    if _has_password(row):
        if not body.password or not verify_password(body.password, row["password_hash"]):
            reauth_limit.hit(user.id)
            raise HTTPException(403, "비밀번호가 맞지 않습니다." if body.password else "계정 비밀번호를 넣어 주세요.")
    else:
        r = c.execute("select * from ai_reauth_codes where user_id = ?", (user.id,)).fetchone()
        with _code_lock:
            fails = _code_fails.get(user.id, 0)
        ok = (
            r is not None
            and r["expires_at"] > now_ms()
            and fails < CODE_TRIES
            and body.emailCode
            and hmac.compare_digest(r["code_hash"], hashlib.sha256(f"{user.id}:{body.emailCode.strip()}".encode()).hexdigest())
        )
        if not ok:
            reauth_limit.hit(user.id)
            if body.emailCode:
                with _code_lock:
                    _code_fails[user.id] = _code_fails.get(user.id, 0) + 1
            raise HTTPException(403, "메일로 받은 확인 코드가 맞지 않거나 지났습니다." if body.emailCode else "메일로 확인 코드를 받아 넣어 주세요.")
        if not first_only:
            c.execute("delete from ai_reauth_codes where user_id = ?", (user.id,))
            with _code_lock:
                _code_fails.pop(user.id, None)
    t = twofa._row(c, user.id)
    if first_only:
        if t is not None and t["enabled_at"] is not None and not body.code:
            raise HTTPException(403, "2단계 인증 코드를 넣어 주세요.")
        return
    if t is not None and t["enabled_at"] is not None:
        if not body.code or not twofa._check_code(c, t, body.code.strip()):
            reauth_limit.hit(user.id)
            raise HTTPException(403, "2단계 인증 코드가 맞지 않습니다." if body.code else "2단계 인증 코드를 넣어 주세요.")


def _notice(s: Settings, user: User, what: str, request: Request) -> None:
    """키·한도를 바꿀 때마다 계정 메일로 알린다 (본인이 아니면 바로 알 수 있게)"""
    try:
        mailer.send(
            s,
            user.email,
            "note: AI 설정이 바뀌었습니다",
            f"note 계정의 AI 설정이 바뀌었습니다.\n\n바뀐 것: {what}\n접속 주소: {client_ip(request)}\n\n"
            "본인이 한 일이 아니면 바로 비밀번호를 바꾸고(모든 기기 로그아웃), AI 회사 관리 화면에서 그 키를 폐기하세요.",
        )
    except Exception:  # noqa: BLE001 — 메일이 안 가도 설정은 바뀐다
        log.warning("AI 설정 변경 알림 메일을 보내지 못했습니다 (%s)", user.id)


# ───────────────────────── API ─────────────────────────


def _key_out(c: sqlite3.Connection, s: Settings, user_id: str) -> dict | None:
    row = c.execute("select provider, model, base_url, key_hint, stt_model, embed_model, saved_at, key_enc from ai_keys where user_id = ?", (user_id,)).fetchone()
    if row is None:
        return None
    return {
        "provider": row["provider"],
        "model": row["model"],
        "baseUrl": row["base_url"],
        "hint": row["key_hint"],
        "sttModel": row["stt_model"],
        "embedModel": row["embed_model"],
        "savedAt": row["saved_at"],
        "broken": row["provider"] != ai.FREE and decrypt(s, user_id, row["key_enc"]) is None,
    }


@router.get("")
def account(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    row = c.execute("select password_hash from users where id = ?", (user.id,)).fetchone()
    with db.read(c):
        usage = ai.own_usage(c, user.id)
        recent = [
            {"at": r["at"], "feature": r["feature"], "source": r["source"], "model": r["model"], "inputTokens": r["input_tokens"], "outputTokens": r["output_tokens"], "status": r["status"]}
            for r in c.execute("select * from ai_calls where user_id = ? order by at desc, id desc limit 30", (user.id,))
        ]
        server_today = ai.used_today(c, user.id)
    return {
        "userKeys": s.ai_user_keys,
        "key": _key_out(c, s, user.id),
        "prefs": get_prefs(c, user.id),
        "usage": {**usage, "serverToday": server_today, "serverDailyLimit": s.ai_daily_limit},
        "recent": recent,
        # 서버 키를 빌려 쓸 수 있는지 (자기 키가 없을 때)
        "serverAi": ai.enabled(s),
        "needs": {"password": row is not None and _has_password(row), "twoFactor": twofa.enabled(c, user.id)},
        # Gemini 무료(기본 키): 서버 주인이 넣은 무료 키를 같이 쓴다. 키는 절대 보내지 않는다.
        "free": {
            "available": ai.free_available(s),
            "model": s.gemini_free_model if ai.free_available(s) else "",
            "dailyLimit": s.gemini_free_user_daily,
            "usedToday": ai.free_used_today(c, user.id),
        },
        "providers": {k: {"label": v["label"], "model": v["model"], "stt": v["stt"], "embed": v["embed"], "console": v["console"]} for k, v in ai.PROVIDERS.items()},
    }


class KeyIn(Reauth):
    provider: str = Field(max_length=20)
    model: str = Field("", max_length=120)
    baseUrl: str = Field("", max_length=300)
    # 비우면(같은 회사일 때) 저장된 키를 그대로 쓴다 — 모델만 바꿀 때
    key: str = Field("", max_length=MAX_KEY)
    sttModel: str = Field("", max_length=120)
    embedModel: str = Field("", max_length=120)


def _clean_model(m: str) -> str:
    m = m.strip()
    if any(ch.isspace() or ord(ch) < 32 for ch in m):
        raise HTTPException(422, "모델 이름에 빈칸을 넣을 수 없습니다.")
    return m


@router.put("/key")
def save_key(body: KeyIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not s.ai_user_keys:
        raise HTTPException(403, "이 서버는 계정별 AI 키를 쓰지 않도록 설정돼 있습니다.")
    kind = body.provider
    if kind not in ai.PROVIDERS:
        raise HTTPException(422, "AI 회사를 골라 주세요.")
    spec = ai.PROVIDERS[kind]
    model = _clean_model(body.model) or spec["model"]
    if not model:
        raise HTTPException(422, "모델 이름을 넣어 주세요.")
    stt_model = _clean_model(body.sttModel) if kind in ("openai", "custom") else ""
    embed_model = _clean_model(body.embedModel) if kind != "anthropic" else ""
    base = ""
    if kind == "custom":
        from . import outbound

        base = body.baseUrl.strip().rstrip("/")
        if not base:
            raise HTTPException(422, "AI 서버 주소를 넣어 주세요. 예) https://openrouter.ai/api/v1")
        try:
            outbound.check_url(base, s.ai_url_allowlist)
        except outbound.Blocked as e:
            raise HTTPException(422, str(e))
    key = body.key.strip()
    if any(ch.isspace() for ch in key):
        raise HTTPException(422, "키에 빈칸이나 줄바꿈이 들어 있습니다. 키만 정확히 붙여 넣어 주세요.")
    with db.read(c):
        reauth(c, user, body, first_only=True)
    old = load_key(c, s, user.id)
    if not key:
        # 키를 비우면: 같은 회사·주소의 저장된 키를 그대로 (모델만 바꾸기). 직접 주소는 키 없이도(집 안 Ollama)
        if old and not old.get("broken") and old["provider"] == kind and (kind != "custom" or old["base_url"] == base):
            key = old["key"]
        elif kind != "custom":
            raise HTTPException(422, "API 키를 넣어 주세요.")
    save_limit.check(user.id)
    p = ai.user_provider(s, kind, model, base, key)
    try:
        p.validate()
    except ai.AiError as e:
        raise HTTPException(422 if e.status < 500 else e.status, "키를 확인하지 못했습니다: " + e.message)
    t = now_ms()
    with db.write(c):
        reauth(c, user, body)  # 2단계 코드는 여기서 한 번 쓰고 없앤다
        c.execute(
            "insert into ai_keys (user_id, provider, model, base_url, key_enc, key_hint, stt_model, embed_model, saved_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)"
            " on conflict (user_id) do update set provider = excluded.provider, model = excluded.model, base_url = excluded.base_url, key_enc = excluded.key_enc,"
            " key_hint = excluded.key_hint, stt_model = excluded.stt_model, embed_model = excluded.embed_model, saved_at = excluded.saved_at",
            (user.id, kind, model, base, encrypt(s, user.id, key) if key else "", hint(key), stt_model, embed_model, t),
        )
        c.execute("insert into ai_prefs (user_id) values (?) on conflict (user_id) do nothing", (user.id,))
    what = f"{spec['label']} 키 {'바꿈' if old else '넣음'} ({hint(key) or '키 없음'}, 모델 {model})"
    _notice(s, user, what, request)
    log.info("AI 키 저장: %s %s", user.id, kind)
    return {"ok": True, "key": _key_out(c, s, user.id)}


@router.post("/key/delete")
def delete_key(body: Reauth, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    with db.write(c):
        had = c.execute("select provider, key_hint from ai_keys where user_id = ?", (user.id,)).fetchone()
        free = had is not None and had["provider"] == ai.FREE
        if not free:  # Gemini 무료 선택을 그만두는 건 돈과 상관없어 확인 없이
            reauth(c, user, body)
        c.execute("delete from ai_keys where user_id = ?", (user.id,))
    if had and not free:
        _notice(s, user, f"AI 키 지움 ({had['key_hint']})", request)
    return {"ok": True}


class FreeIn(Reauth):
    # 안내(무료 한도·Google 제품 개선에 쓰일 수 있음·서버 주인 키)를 읽고 동의했는지
    agree: bool = False


@router.put("/free")
def use_free(body: FreeIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    """Gemini 무료(기본 키) 고르기. 키를 넣지 않는다. 자기 키가 있으면 그 키를 지우므로 본인 확인을 거친다."""
    if not ai.free_available(s):
        raise HTTPException(503, "이 서버에는 Gemini 무료 기본 키가 없습니다. 서버 관리자가 NOTE_GEMINI_FREE_KEY를 넣어야 합니다.")
    if not body.agree:
        raise HTTPException(422, "안내를 읽고 동의해야 고를 수 있습니다.")
    with db.write(c):
        old = c.execute("select provider, key_hint from ai_keys where user_id = ?", (user.id,)).fetchone()
        replaced = old is not None and old["provider"] != ai.FREE
        if replaced:
            reauth(c, user, body)
        c.execute(
            "insert into ai_keys (user_id, provider, model, base_url, key_enc, key_hint, stt_model, embed_model, saved_at) values (?, ?, ?, '', '', '', '', '', ?)"
            " on conflict (user_id) do update set provider = excluded.provider, model = excluded.model, base_url = '', key_enc = '',"
            " key_hint = '', stt_model = '', embed_model = '', saved_at = excluded.saved_at",
            (user.id, ai.FREE, s.gemini_free_model, now_ms()),
        )
        c.execute("insert into ai_prefs (user_id) values (?) on conflict (user_id) do nothing", (user.id,))
    if replaced:
        _notice(s, user, f"AI 키 지우고 Gemini 무료(기본 키)로 바꿈 ({old['key_hint']})", request)
    log.info("Gemini 무료 키 고름: %s", user.id)
    return {"ok": True, "key": _key_out(c, s, user.id)}


class PrefsIn(Reauth):
    paused: bool
    dailyRequests: int = Field(ge=0, le=100_000)
    monthlyRequests: int = Field(ge=0, le=1_000_000)
    monthlyTokens: int = Field(ge=0, le=10_000_000_000)
    autoOcr: bool = False


def _raises(old: dict, new: PrefsIn) -> list[str]:
    """돈이 더 나갈 수 있게 바뀌는 것들 (이때만 비밀번호를 다시 묻는다). 0은 제한 없음."""
    out = []
    if old["paused"] and not new.paused:
        out.append("AI 다시 켬")
    for k, label in (("dailyRequests", "하루 요청 수"), ("monthlyRequests", "한 달 요청 수"), ("monthlyTokens", "한 달 토큰")):
        o, n = old[k], getattr(new, k)
        if (o and not n) or (o and n > o):
            out.append(f"{label} {o:,} → {'제한 없음' if not n else f'{n:,}'}")
    if new.autoOcr and not old["autoOcr"]:
        out.append("첨부 자동 글자 인식 켬")
    return out


@router.put("/prefs")
def save_prefs(body: PrefsIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    with db.write(c):
        old = get_prefs(c, user.id)
        raised = _raises(old, body)
        if raised:
            reauth(c, user, body)
        c.execute(
            "insert into ai_prefs (user_id, paused, daily_requests, monthly_requests, monthly_tokens, auto_ocr) values (?, ?, ?, ?, ?, ?)"
            " on conflict (user_id) do update set paused = excluded.paused, daily_requests = excluded.daily_requests,"
            " monthly_requests = excluded.monthly_requests, monthly_tokens = excluded.monthly_tokens, auto_ocr = excluded.auto_ocr",
            (user.id, int(body.paused), body.dailyRequests, body.monthlyRequests, body.monthlyTokens, int(body.autoOcr)),
        )
    if raised:
        _notice(s, user, ", ".join(raised), request)
    return {"ok": True, "prefs": get_prefs(c, user.id)}


@router.post("/email-code")
def email_code(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    """비밀번호가 없는 계정(Google 로그인)의 본인 확인용 6자리 코드를 계정 메일로 보낸다"""
    row = c.execute("select * from users where id = ?", (user.id,)).fetchone()
    if row is None or _has_password(row):
        raise HTTPException(400, "이 계정은 비밀번호로 확인합니다.")
    code_limit.check(user.id)
    code = f"{secrets.randbelow(1_000_000):06d}"
    with _code_lock:
        _code_fails.pop(user.id, None)
    with db.write(c):
        c.execute(
            "insert into ai_reauth_codes (user_id, code_hash, expires_at, tries) values (?, ?, ?, 0)"
            " on conflict (user_id) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0",
            (user.id, hashlib.sha256(f"{user.id}:{code}".encode()).hexdigest(), now_ms() + CODE_TTL),
        )
    mailer.send(s, user.email, "note: 본인 확인 코드", f"계정 설정(AI 키·한도, 2단계 인증 켜기)을 바꾸려면 이 코드를 넣으세요: {code}\n\n10분 동안 쓸 수 있습니다. 요청하지 않았다면 비밀번호·로그인 기기를 확인하세요.")
    return {"ok": True}
