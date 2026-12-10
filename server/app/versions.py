"""노트 기록 API: 이전 버전 목록과 내용. 노트를 볼 수 있는 사람(주인, 공유받은 사람)이면 볼 수 있다.
공유받은 사람은 공유받은 뒤에 남은 버전만 본다(공유 전에 쓰고 지운 내용이 기록으로 새지 않게).

GET /api/notes/{owner}/{guid}/versions        최신 순 목록
GET /api/notes/{owner}/{guid}/versions/{id}   그 버전의 제목·본문
되돌리기는 화면이 이 내용으로 평소처럼 저장한다 (주인은 동기화, 받은 사람은 공유 저장 API).
"""
from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException

from . import db
from .deps import User, conn, current_user
from .security import now_ms
from .sharing import require
from .sync import check_guid

router = APIRouter(prefix="/api")

READERS = ("owner", "full", "modify", "read")


def shared_since(c: sqlite3.Connection, owner: str, guid: str, user: User) -> int | None:
    """공유받은 사람이 이 노트를 처음 볼 수 있게 된 때 (노트·노트북·스페이스 공유 중 가장 이른 것). 주인이면 None."""
    if owner == user.id:
        return None
    email = user.confirmed_email or "\x00"
    row = c.execute("select json_extract(data, '$.notebookGuid') from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)).fetchone()
    nb = row[0] if row and isinstance(row[0], str) else None
    times = [r[0] for r in c.execute("select created_at from note_shares where owner_id = ? and note_guid = ? and email = ?", (owner, guid, email))]
    if nb:
        times += [r[0] for r in c.execute("select created_at from notebook_shares where owner_id = ? and notebook_guid = ? and email = ?", (owner, nb, email))]
        # 스페이스: 내가 들어온 때(스페이스 주인이면 만든 때)와 노트북이 스페이스에 들어온 때 중 늦은 것
        times += [r[0] for r in c.execute(
            """
            select max(coalesce(m.created_at, s.created_at), sn.created_at) from space_notebooks sn
              join spaces s on s.id = sn.space_id
              left join space_members m on m.space_id = s.id and m.email = ?
             where sn.owner_id = ? and sn.notebook_guid = ? and (m.email is not null or s.owner_id = ?)
            """,
            (email, owner, nb, user.id),
        )]
    return min(times) if times else now_ms()


@router.get("/notes/{owner}/{guid}/versions")
def list_versions(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        require(c, owner, guid, user, READERS)
        since = shared_since(c, owner, guid, user) or 0
        rows = c.execute(
            "select id, saved_at, updated, title, content_length from note_versions where user_id = ? and note_guid = ? and saved_at >= ?"
            " order by saved_at desc, id desc",
            (owner, guid, since),
        ).fetchall()
    return [{"id": r["id"], "savedAt": r["saved_at"], "updated": r["updated"], "title": r["title"], "contentLength": r["content_length"]} for r in rows]


@router.get("/notes/{owner}/{guid}/versions/{vid}")
def get_version(owner: str, guid: str, vid: int, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        require(c, owner, guid, user, READERS)
        since = shared_since(c, owner, guid, user) or 0
        r = c.execute(
            "select id, saved_at, data from note_versions where id = ? and user_id = ? and note_guid = ? and saved_at >= ?", (vid, owner, guid, since)
        ).fetchone()
    if r is None:
        raise HTTPException(404, "없는 버전입니다.")
    d = json.loads(r["data"])
    return {
        "id": r["id"], "savedAt": r["saved_at"], "updated": d.get("updated"), "title": d.get("title") or "",
        "content": d.get("content"), "contentText": d.get("contentText") or "", "resources": d.get("resources") or [],
    }
