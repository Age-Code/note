"""실시간 반영 — 서버가 바뀐 것을 화면에 바로 알린다 (Server-Sent Events).

GET /api/sync/events                    내 계정의 updateCount(USN)가 바뀌면 {"updateCount": N}
GET /api/notes/{owner}/{guid}/events    공유받은(또는 내) 노트의 USN·댓글이 바뀌면 {"usn": N, "active": bool, "comments": "개수:시각"}
GET /api/public/{token}/events          링크로 연 노트의 USN이 바뀌면 같은 모양

화면은 알림을 받으면 평소처럼 동기화(또는 노트 다시 읽기)를 한다. 알림 자체에는 내용이 없다.
서버는 연결마다 1초에 한 번 SQLite에서 숫자 하나만 읽는다(라즈베리파이에서도 가벼움).
커밋된 값만 읽으므로 알림을 받고 바로 읽어도 바뀐 내용이 보인다.
EventSource는 Authorization 머리글을 못 보내므로 화면은 fetch 스트림으로 받는다.
"""
from __future__ import annotations

import asyncio
import json
import sqlite3
import threading
import time
from typing import AsyncIterator, Callable

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from . import comments, db
from .deps import User, client_ip, conn, current_user, lenient_user
from .sharing import LINK_GONE, access
from .sync import check_guid

router = APIRouter(prefix="/api")

POLL_S = 1.0
HEARTBEAT_S = 25.0
RECHECK_S = 15.0  # 공유가 끊겼는지 다시 확인하는 간격
MAX_LIFETIME_S = 3600.0  # 한 시간마다 끊고 다시 붙게 한다 (화면이 알아서 다시 연결)

HEADERS = {"cache-control": "no-cache", "x-accel-buffering": "no", "connection": "keep-alive"}


# 열어 둘 수 있는 실시간 연결 수. 연결마다 DB 연결 하나와 1초 폴링을 쓰므로 라즈베리파이가 버티게 막아 둔다.
PER_KEY = 16  # 한 사람(또는 링크로 여는 한 IP)
TOTAL = 400
_open: dict[str, int] = {}
_open_lock = threading.Lock()


def _check_room(key: str) -> None:
    with _open_lock:
        if _open.get(key, 0) >= PER_KEY or sum(_open.values()) >= TOTAL:
            raise HTTPException(429, "실시간 연결이 너무 많습니다. 안 쓰는 탭을 닫고 다시 시도하세요.")


def _event(data: dict) -> bytes:
    return f"data: {json.dumps(data, separators=(',', ':'))}\n\n".encode()


async def stream(request: Request, c: sqlite3.Connection, read: Callable[[], dict | None], allowed: Callable[[], bool] | None = None, key: str = "") -> AsyncIterator[bytes]:
    """read()가 돌려주는 값이 바뀔 때마다 보낸다. None이면(노트가 사라짐 등) 끝낸다."""
    with _open_lock:
        _open[key] = _open.get(key, 0) + 1
    try:
        last = None
        started = last_beat = last_check = time.monotonic()
        yield b"retry: 3000\n\n"
        while True:
            now = time.monotonic()
            if allowed and now - last_check >= RECHECK_S:
                last_check = now
                if not allowed():
                    yield _event({"gone": True})
                    return
            cur = read()
            if cur is None:
                yield _event({"gone": True})
                return
            if cur != last:
                last = cur
                last_beat = now
                yield _event(cur)
            elif now - last_beat >= HEARTBEAT_S:
                last_beat = now
                yield b": ping\n\n"
            if now - started >= MAX_LIFETIME_S or await request.is_disconnected():
                return
            await asyncio.sleep(POLL_S)
    finally:
        c.close()
        with _open_lock:
            n = _open.get(key, 1) - 1
            if n > 0:
                _open[key] = n
            else:
                _open.pop(key, None)


def own_conn(request: Request) -> sqlite3.Connection:
    """스트림이 끝날 때까지 쓰는 연결 (요청이 끝나면 닫히는 공용 연결과 따로)"""
    return db.connect(request.app.state.settings.database)


@router.get("/sync/events")
async def sync_events(request: Request, user: User = Depends(current_user)):
    _check_room(f"u:{user.id}")
    c = own_conn(request)

    def read():
        row = c.execute("select update_count from sync_accounts where user_id = ?", (user.id,)).fetchone()
        return {"updateCount": row[0] if row else 0}

    def still() -> bool:
        # 로그아웃·비밀번호 재설정으로 세션이 끊기면 열린 연결도 닫는다
        return c.execute("select 1 from sessions where token_hash = ? and expires_at > ?", (user.token_hash, int(time.time() * 1000))).fetchone() is not None

    return StreamingResponse(stream(request, c, read, still, key=f"u:{user.id}"), media_type="text/event-stream", headers=HEADERS)


def _note_state(c: sqlite3.Connection, owner: str, guid: str, memo: dict | None = None) -> dict | None:
    # 1초마다 부르므로 노트 본문(수 MB일 수 있음)은 풀지 않는다: USN만 읽고, USN이 바뀌었을 때만 휴지통 여부를 다시 본다
    row = c.execute("select usn from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)).fetchone()
    if row is None:
        return None
    usn = row[0]
    if memo is None or memo.get("usn") != usn:
        r = c.execute(
            "select json_type(data, '$.active') is not 'false' from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)
        ).fetchone()
        if r is None:
            return None
        active = bool(r[0])
        if memo is not None:
            memo.update(usn=usn, active=active)
    else:
        active = memo["active"]
    return {"usn": usn, "active": active, "comments": comments.state(c, owner, guid)}


@router.get("/notes/{owner}/{guid}/events")
async def shared_events(owner: str, guid: str, request: Request, user: User = Depends(current_user), c0: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    if access(c0, owner, guid, user) is None:
        raise HTTPException(403, "이 노트를 열 권한이 없습니다.")
    _check_room(f"u:{user.id}")
    c = own_conn(request)
    memo: dict = {}
    return StreamingResponse(
        stream(request, c, lambda: _note_state(c, owner, guid, memo), lambda: access(c, owner, guid, user) is not None, key=f"u:{user.id}"),
        media_type="text/event-stream",
        headers=HEADERS,
    )


@router.get("/public/{token}/events")
async def public_events(token: str, request: Request, user: User | None = Depends(lenient_user), c0: sqlite3.Connection = Depends(conn)):
    link = c0.execute("select owner_id, note_guid from note_links where token = ?", (token,)).fetchone()
    if link is None:
        raise HTTPException(404, LINK_GONE)
    owner, guid = link["owner_id"], link["note_guid"]
    key = f"u:{user.id}" if user else f"ip:{client_ip(request)}"
    _check_room(key)
    c = own_conn(request)

    def still():
        return c.execute("select 1 from note_links where token = ?", (token,)).fetchone() is not None

    memo: dict = {}
    return StreamingResponse(stream(request, c, lambda: _note_state(c, owner, guid, memo), still, key=key), media_type="text/event-stream", headers=HEADERS)
