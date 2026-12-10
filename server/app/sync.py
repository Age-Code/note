"""USN 동기화 API (구현 명세 ① §7). 클라이언트의 SyncServer 인터페이스와 1:1로 맞춘다.

GET    /api/sync/state                         getSyncState
GET    /api/sync/chunk?afterUsn=&maxEntries=&kinds=   getFilteredSyncChunk (kinds: 받을 종류, 쉼표로. 없으면 예전 4종)
PUT    /api/sync/{kind}/{guid}                 서버 USN이 expectedUsn과 같을 때만 저장, 아니면 서버본을 돌려준다
DELETE /api/sync/{kind}/{guid}                 영구 삭제 (다른 기기가 지우도록 USN과 함께 남긴다)
"""
from __future__ import annotations

import json
import sqlite3
import uuid
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from . import db, history
from .config import Settings
from .deps import User, conn, current_user, settings
from .security import now_ms

router = APIRouter(prefix="/api/sync")

KINDS = ("note", "notebook", "tag", "search", "task", "event", "template", "pref")
# kinds를 보내지 않는 예전 앱은 작업·일정을 모르므로 보내지 않는다 (받으면 저장할 곳이 없어 멈춘다)
LEGACY_KINDS = ("note", "notebook", "tag", "search")
MAX_ENTITY_BYTES = 12 * 1024 * 1024


def check_kind(kind: str) -> str:
    if kind not in KINDS:
        raise HTTPException(422, f"알 수 없는 종류: {kind}")
    return kind


def check_guid(guid: str) -> str:
    try:
        return str(uuid.UUID(guid))
    except ValueError:
        raise HTTPException(422, "guid 형식이 올바르지 않습니다.") from None


def bump_usn(c: sqlite3.Connection, user_id: str) -> int:
    """사용자의 updateCount를 1 올리고 새 USN을 돌려준다. 쓰기 트랜잭션 안에서만 부른다."""
    c.execute("insert into sync_accounts (user_id) values (?) on conflict (user_id) do nothing", (user_id,))
    return c.execute(
        "update sync_accounts set update_count = update_count + 1 where user_id = ? returning update_count", (user_id,)
    ).fetchone()[0]


def with_usn(data: str, usn: int) -> dict[str, Any]:
    d = json.loads(data)
    d["usn"] = usn
    d["dirty"] = False
    return d


def _entity_json(data: str, usn: int) -> str:
    """with_usn과 같은 결과를 JSON 글로 (풀지 않고 끝에 usn·dirty를 붙인다)"""
    t = data.rstrip()
    if not t.endswith("}") or not t.startswith("{"):
        return json.dumps(with_usn(data, usn), ensure_ascii=False)
    body = t[:-1].rstrip()
    sep = "" if body.endswith("{") else ","
    return f'{body}{sep}"usn":{int(usn)},"dirty":false}}'


def delete_shares(c: sqlite3.Connection, owner_id: str, guid: str) -> None:
    c.execute("delete from note_shares where owner_id = ? and note_guid = ?", (owner_id, guid))
    c.execute("delete from note_links where owner_id = ? and note_guid = ?", (owner_id, guid))


@router.get("/state")
def state(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    row = c.execute("select update_count, full_sync_before from sync_accounts where user_id = ?", (user.id,)).fetchone()
    return {
        "currentTime": now_ms(),
        "updateCount": row["update_count"] if row else 0,
        "fullSyncBefore": row["full_sync_before"] if row else 0,
    }


@router.get("/chunk")
def chunk(afterUsn: int = 0, maxEntries: int = 100, kinds: str | None = None, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    lim = min(max(maxEntries, 1), 500)
    wanted = [k for k in (kinds.split(",") if kinds else LEGACY_KINDS) if k in KINDS] or list(LEGACY_KINDS)
    marks = ",".join("?" * len(wanted))
    with db.read(c):
        total = c.execute("select update_count from sync_accounts where user_id = ?", (user.id,)).fetchone()
        rows = c.execute(
            f"""
            select * from (
              select usn, kind, guid, data from sync_entities where user_id = ? and usn > ? and kind in ({marks})
              union all
              select usn, kind, guid, null from sync_expunged where user_id = ? and usn > ? and kind in ({marks})
            ) order by usn limit ?
            """,
            (user.id, afterUsn, *wanted, user.id, afterUsn, *wanted, lim),
        ).fetchall()
    # 저장된 JSON 글을 풀었다 다시 만들지 않고 그대로 이어 붙인다 (한 번에 수 MB라 라즈베리파이에서 가장 무거운 요청이었다).
    # usn·dirty는 끝에 덧붙인다: 저장본에는 없고(upload가 뺌), 혹시 있어도 JSON은 뒤의 값이 이긴다.
    items = ['{"kind":"%s","entity":%s}' % (r["kind"], _entity_json(r["data"], r["usn"])) for r in rows if r["data"] is not None]
    expunged = [json.dumps({"kind": r["kind"], "guid": r["guid"], "usn": r["usn"]}) for r in rows if r["data"] is None]
    body = '{"chunkHighUSN":%d,"updateCount":%d,"items":[%s],"expunged":[%s]}' % (
        rows[-1]["usn"] if rows else afterUsn, total["update_count"] if total else 0, ",".join(items), ",".join(expunged)
    )
    return Response(body.encode(), media_type="application/json")


class UploadIn(BaseModel):
    entity: dict[str, Any]
    expectedUsn: int


@router.put("/{kind}/{guid}")
def upload(kind: str, guid: str, body: UploadIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    check_kind(kind)
    guid = check_guid(guid)
    entity = {k: v for k, v in body.entity.items() if k not in ("usn", "dirty")}
    if str(entity.get("guid", "")).lower() != guid:
        raise HTTPException(422, "주소의 guid와 내용의 guid가 다릅니다.")
    entity["guid"] = guid
    try:
        data = db.dumps(entity)
    except ValueError:
        raise HTTPException(422, "숫자가 아닌 값(NaN·Infinity)은 저장할 수 없습니다.") from None
    if len(data.encode()) > MAX_ENTITY_BYTES:
        raise HTTPException(413, "노트가 너무 큽니다.")
    with db.write(c):
        cur = c.execute(
            "select usn, data from sync_entities where user_id = ? and kind = ? and guid = ?", (user.id, kind, guid)
        ).fetchone()
        if cur is not None and cur["usn"] != body.expectedUsn:
            return {"ok": False, "server": with_usn(cur["data"], cur["usn"])}
        if kind == "note" and cur is not None:
            history.record(c, s, user.id, guid, cur["data"], cur["usn"], entity)
        n = bump_usn(c, user.id)
        c.execute(
            "insert into sync_entities (user_id, kind, guid, usn, data) values (?, ?, ?, ?, ?)"
            " on conflict (user_id, kind, guid) do update set usn = excluded.usn, data = excluded.data",
            (user.id, kind, guid, n, data),
        )
        # 다른 기기에서 지운 뒤 이 기기에서 고친 것이면 되살린다
        c.execute("delete from sync_expunged where user_id = ? and kind = ? and guid = ?", (user.id, kind, guid))
    if kind == "event":
        from .calsync import nudge  # calsync가 sync를 불러오므로 여기서

        nudge(user.id)  # 연결한 구글·아웃룩 캘린더에 곧바로 보낸다
    return {"ok": True, "usn": n}


@router.delete("/{kind}/{guid}")
def expunge(kind: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    check_kind(kind)
    guid = check_guid(guid)
    old = c.execute("select data from sync_entities where user_id = ? and kind = ? and guid = ?", (user.id, kind, guid)).fetchone()
    with db.write(c):
        n = bump_usn(c, user.id)
        c.execute("delete from sync_entities where user_id = ? and kind = ? and guid = ?", (user.id, kind, guid))
        c.execute(
            "insert into sync_expunged (user_id, kind, guid, usn) values (?, ?, ?, ?)"
            " on conflict (user_id, kind, guid) do update set usn = excluded.usn",
            (user.id, kind, guid, n),
        )
        if kind == "note":
            delete_shares(c, user.id, guid)  # 노트를 영구 삭제하면 공유도 함께 지운다
            history.forget(c, user.id, guid)  # 노트 기록도
            c.execute("delete from note_comments where owner_id = ? and note_guid = ?", (user.id, guid))  # 댓글도
            c.execute("delete from note_reactions where owner_id = ? and note_guid = ?", (user.id, guid))  # 반응도
        if kind == "notebook":
            c.execute("delete from notebook_shares where owner_id = ? and notebook_guid = ?", (user.id, guid))
    if kind == "note" and old is not None:
        from .files import gc_user, referenced_in  # files가 sync를 불러오므로 여기서

        gc_user(c, s, user.id, only=referenced_in(old["data"]))  # 다른 노트에 없는 첨부는 디스크에서도 지운다
    if kind == "event":
        from .calsync import nudge

        nudge(user.id)
    return {"usn": n}
