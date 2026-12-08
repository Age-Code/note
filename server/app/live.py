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
import time
from typing import AsyncIterator, Callable

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse

from . import comments, db
from .deps import User, conn, current_user, lenient_user
from .sharing import LINK_GONE, access, is_active, note_row
from .sync import check_guid

router = APIRouter(prefix="/api")

POLL_S = 1.0
HEARTBEAT_S = 25.0
RECHECK_S = 15.0  # 공유가 끊겼는지 다시 확인하는 간격
MAX_LIFETIME_S = 3600.0  # 한 시간마다 끊고 다시 붙게 한다 (화면이 알아서 다시 연결)

HEADERS = {"cache-control": "no-cache", "x-accel-buffering": "no", "connection": "keep-alive"}


def _event(data: dict) -> bytes:
    return f"data: {json.dumps(data, separators=(',', ':'))}\n\n".encode()


async def stream(request: Request, c: sqlite3.Connection, read: Callable[[], dict | None], allowed: Callable[[], bool] | None = None) -> AsyncIterator[bytes]:
    """read()가 돌려주는 값이 바뀔 때마다 보낸다. None이면(노트가 사라짐 등) 끝낸다."""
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


def own_conn(request: Request) -> sqlite3.Connection:
    """스트림이 끝날 때까지 쓰는 연결 (요청이 끝나면 닫히는 공용 연결과 따로)"""
    return db.connect(request.app.state.settings.database)


@router.get("/sync/events")
async def sync_events(request: Request, user: User = Depends(current_user)):
    c = own_conn(request)

    def read():
        row = c.execute("select update_count from sync_accounts where user_id = ?", (user.id,)).fetchone()
        return {"updateCount": row[0] if row else 0}

    return StreamingResponse(stream(request, c, read), media_type="text/event-stream", headers=HEADERS)


def _note_state(c: sqlite3.Connection, owner: str, guid: str) -> dict | None:
    row = note_row(c, owner, guid)
    if row is None:
        return None
    return {"usn": row["usn"], "active": is_active(json.loads(row["data"])), "comments": comments.state(c, owner, guid)}


@router.get("/notes/{owner}/{guid}/events")
async def shared_events(owner: str, guid: str, request: Request, user: User = Depends(current_user), c0: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    if access(c0, owner, guid, user) is None:
        raise HTTPException(403, "이 노트를 열 권한이 없습니다.")
    c = own_conn(request)
    return StreamingResponse(
        stream(request, c, lambda: _note_state(c, owner, guid), lambda: access(c, owner, guid, user) is not None),
        media_type="text/event-stream",
        headers=HEADERS,
    )


@router.get("/public/{token}/events")
async def public_events(token: str, request: Request, _: User | None = Depends(lenient_user), c0: sqlite3.Connection = Depends(conn)):
    link = c0.execute("select owner_id, note_guid from note_links where token = ?", (token,)).fetchone()
    if link is None:
        raise HTTPException(404, LINK_GONE)
    owner, guid = link["owner_id"], link["note_guid"]
    c = own_conn(request)

    def still():
        return c.execute("select 1 from note_links where token = ?", (token,)).fetchone() is not None

    return StreamingResponse(stream(request, c, lambda: _note_state(c, owner, guid), still), media_type="text/event-stream", headers=HEADERS)
