"""요청마다 쓰는 공통 부품: DB 연결, 로그인 사용자, 간단한 요청 횟수 제한"""
from __future__ import annotations

import sqlite3
import threading
import time
from collections import deque
from dataclasses import dataclass
from typing import Iterator

from fastapi import Depends, HTTPException, Request

from . import db
from .config import Settings
from .security import now_ms, token_hash

DAY_MS = 86_400_000


def settings(request: Request) -> Settings:
    return request.app.state.settings


def conn(request: Request) -> Iterator[sqlite3.Connection]:
    pool: db.Pool | None = getattr(request.app.state, "pool", None)
    if pool is None:
        c = db.connect(request.app.state.settings.database)
        try:
            yield c
        finally:
            c.close()
        return
    c = pool.get()
    try:
        yield c
    finally:
        pool.put(c)


@dataclass
class User:
    id: str
    email: str
    email_confirmed: bool
    token_hash: str

    @property
    def confirmed_email(self) -> str | None:
        """확인된 이메일 (확인 전이면 None — 남의 주소로 가입해 공유를 가로채지 못하게)"""
        return self.email if self.email_confirmed else None

    def public(self) -> dict:
        return {"id": self.id, "email": self.email, "emailConfirmed": self.email_confirmed}


def _bearer(request: Request) -> str | None:
    h = request.headers.get("authorization", "")
    if h.lower().startswith("bearer "):
        return h[7:].strip() or None
    return None


def optional_user(request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)) -> User | None:
    token = _bearer(request)
    if not token:
        return None
    th = token_hash(token)
    row = c.execute(
        "select u.id, u.email, u.email_confirmed_at, s.expires_at, s.last_used_at from sessions s join users u on u.id = s.user_id"
        " where s.token_hash = ?",
        (th,),
    ).fetchone()
    t = now_ms()
    if row is None or row["expires_at"] < t:
        raise HTTPException(401, "로그인이 만료되었습니다. 다시 로그인하세요.")
    # 쓰는 동안은 만료를 미룬다 (한 시간에 한 번만 기록)
    if t - row["last_used_at"] > 3_600_000:
        with db.write(c):
            c.execute(
                "update sessions set last_used_at = ?, expires_at = ? where token_hash = ?",
                (t, t + s.session_days * DAY_MS, th),
            )
    return User(row["id"], row["email"], row["email_confirmed_at"] is not None, th)


def lenient_user(request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)) -> User | None:
    """로그인했으면 그 사용자, 만료됐거나 안 했으면 None (링크 방문처럼 로그인이 필요 없는 요청용)"""
    try:
        return optional_user(request, c, s)
    except HTTPException:
        return None


def current_user(user: User | None = Depends(optional_user)) -> User:
    if user is None:
        raise HTTPException(401, "로그인이 필요합니다.")
    return user


ALL_LIMITERS: list["RateLimiter"] = []


class RateLimiter:
    """창(window) 안에서 같은 키로 limit번을 넘으면 막는다. 프로세스 하나 기준(메모리).

    키(이메일·IP·계정)마다 시각 목록을 들고 있으므로, 창이 지난 키는 가끔 통째로 지운다.
    지우지 않으면 매번 다른 이메일·IP로 시도할 때마다 키가 쌓여 메모리가 줄지 않는다."""

    SWEEP_AT = 1024  # 키가 이만큼 쌓이면 오래된 키를 훑어 지운다 (지운 뒤 남은 수의 두 배가 다음 기준)

    def __init__(self, limit: int, window_s: float):
        self.limit, self.window = limit, window_s
        self.hits: dict[str, deque[float]] = {}
        self.lock = threading.Lock()
        self._next = self.SWEEP_AT
        ALL_LIMITERS.append(self)

    def _trim(self, q: deque[float], t: float) -> None:
        while q and q[0] <= t - self.window:
            q.popleft()

    def _sweep(self, t: float) -> None:
        cut = t - self.window
        for k in [k for k, q in self.hits.items() if not q or q[-1] <= cut]:
            del self.hits[k]

    def blocked(self, key: str) -> bool:
        with self.lock:
            q = self.hits.get(key)
            if q is None:
                return False  # 세기 전에는 키를 만들지 않는다
            t = time.monotonic()
            self._trim(q, t)
            if not q:
                del self.hits[key]
                return False
            return len(q) >= self.limit

    def hit(self, key: str) -> None:
        with self.lock:
            t = time.monotonic()
            q = self.hits.get(key)
            if q is None:
                if len(self.hits) >= self._next:
                    self._sweep(t)
                    self._next = max(self.SWEEP_AT, 2 * len(self.hits))
                q = self.hits[key] = deque()
            self._trim(q, t)
            q.append(t)

    def check(self, *keys: str) -> None:
        """막힌 키가 있으면 429, 아니면 한 번 센다"""
        if any(self.blocked(k) for k in keys):
            raise HTTPException(429, "요청이 너무 잦습니다. 잠시 뒤 다시 시도하세요.")
        for k in keys:
            self.hit(k)

    def reset(self) -> None:
        with self.lock:
            self.hits.clear()
            self._next = self.SWEEP_AT


def client_ip(request: Request) -> str:
    # Cloudflare Tunnel 뒤: NOTE_CLIENT_IP_HEADER=CF-Connecting-IP 로 실제 주소를 읽는다.
    # (터널은 Pi 안에서 접속하므로 그대로 두면 모든 사람이 같은 IP로 보여, 한 사람이 로그인을 틀려도 모두가 막힌다)
    s = getattr(request.app.state, "settings", None)
    if s is not None and s.client_ip_header:
        v = request.headers.get(s.client_ip_header, "").split(",")[0].strip()
        if v:
            return v[:64]
    # 리버스 프록시(Caddy 등) 뒤라면 uvicorn --proxy-headers로 실제 주소가 들어온다
    return request.client.host if request.client else "?"
