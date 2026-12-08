"""노트 기록 API: 이전 버전 목록과 내용. 노트를 볼 수 있는 사람(주인, 공유받은 사람)이면 볼 수 있다.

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
from .sharing import require
from .sync import check_guid

router = APIRouter(prefix="/api")

READERS = ("owner", "full", "modify", "read")


@router.get("/notes/{owner}/{guid}/versions")
def list_versions(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        require(c, owner, guid, user, READERS)
        rows = c.execute(
            "select id, saved_at, updated, title, content_length from note_versions where user_id = ? and note_guid = ? order by saved_at desc, id desc",
            (owner, guid),
        ).fetchall()
    return [{"id": r["id"], "savedAt": r["saved_at"], "updated": r["updated"], "title": r["title"], "contentLength": r["content_length"]} for r in rows]


@router.get("/notes/{owner}/{guid}/versions/{vid}")
def get_version(owner: str, guid: str, vid: int, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        require(c, owner, guid, user, READERS)
        r = c.execute("select id, saved_at, data from note_versions where id = ? and user_id = ? and note_guid = ?", (vid, owner, guid)).fetchone()
    if r is None:
        raise HTTPException(404, "없는 버전입니다.")
    d = json.loads(r["data"])
    return {
        "id": r["id"], "savedAt": r["saved_at"], "updated": d.get("updated"), "title": d.get("title") or "",
        "content": d.get("content"), "contentText": d.get("contentText") or "", "resources": d.get("resources") or [],
    }
