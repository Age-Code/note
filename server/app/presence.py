"""함께 보기·편집 표시: 같은 노트를 연 사람과 그 사람의 커서(이름표).

POST   /api/notes/{owner}/{guid}/presence  {anchor, head, editing}  → {peers: [...]}  (2~3초마다, 커서가 움직이면 곧바로)
DELETE /api/notes/{owner}/{guid}/presence                             (노트를 닫을 때)

서버 메모리에만 두고 15초 동안 소식이 없으면 사라진다(라즈베리파이에서도 가벼움, 프로세스 하나 기준).
위치는 편집기 문서 위치(정수)라 서로 아직 저장되지 않은 글이 있으면 조금 어긋날 수 있다.
"""
from __future__ import annotations

import hashlib
import sqlite3
import threading
import time

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from .deps import RateLimiter, User, conn, current_user
from .sharing import access
from .sync import check_guid

_SALT = __import__("secrets").token_bytes(16)  # 서버를 다시 띄우면 바뀜 — presence는 메모리에만 있으니 상관없음


def _peer_id(token_hash: str) -> str:
    return hashlib.sha256(_SALT + token_hash.encode()).hexdigest()[:16]

router = APIRouter(prefix="/api")

TTL_S = 15.0
COLORS = ["#e5484d", "#2fa4b8", "#8e4ec6", "#f2673f", "#30a46c", "#0090ff", "#d6409f", "#ad7f58"]
_lock = threading.Lock()
_rooms: dict[tuple[str, str], dict[str, dict]] = {}
limit = RateLimiter(120, 60)


class PresenceIn(BaseModel):
    anchor: int | None = Field(None, ge=0, le=10_000_000)
    head: int | None = Field(None, ge=0, le=10_000_000)
    editing: bool = False


def color_for(email: str) -> str:
    return COLORS[int(hashlib.md5(email.lower().encode()).hexdigest(), 16) % len(COLORS)]


def _check(c: sqlite3.Connection, owner: str, guid: str, user: User) -> tuple[str, str]:
    owner, guid = check_guid(owner), check_guid(guid)
    if access(c, owner, guid, user) is None:
        raise HTTPException(403, "이 노트를 열 권한이 없습니다.")
    return owner, guid


def peers(owner: str, guid: str, me: str) -> list[dict]:
    now = time.monotonic()
    with _lock:
        room = _rooms.get((owner, guid), {})
        for k in [k for k, v in room.items() if now - v["at"] > TTL_S]:
            del room[k]
        if not room:
            _rooms.pop((owner, guid), None)
        return [{k2: v2 for k2, v2 in v.items() if k2 not in ("at", "user")} for k, v in room.items() if k != me]


@router.post("/notes/{owner}/{guid}/presence")
def beat(owner: str, guid: str, body: PresenceIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = _check(c, owner, guid, user)
    limit.check(user.token_hash)
    me = _peer_id(user.token_hash)  # 같은 사람이 두 기기로 열면 따로 보인다 (세션 해시는 남에게 보내지 않음)
    name = user.email.split("@")[0]
    with _lock:
        room = _rooms.setdefault((owner, guid), {})
        room[me] = {
            "id": me, "user": user.id, "name": name, "email": user.email if user.email_confirmed else "", "color": color_for(user.email),
            "anchor": body.anchor, "head": body.head, "editing": body.editing, "at": time.monotonic(),
        }
    return {"peers": peers(owner, guid, me)}


@router.delete("/notes/{owner}/{guid}/presence")
def leave(owner: str, guid: str, user: User = Depends(current_user)):
    owner, guid = check_guid(owner), check_guid(guid)
    with _lock:
        room = _rooms.get((owner, guid))
        if room:
            room.pop(_peer_id(user.token_hash), None)
    return {"ok": True}


def reset() -> None:
    with _lock:
        _rooms.clear()
