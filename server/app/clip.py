"""웹 클리퍼(브라우저 확장)용 API.

GET /api/clip/targets   저장할 곳 고르기: 노트북(기본 노트북 표시)·태그 이름 목록

노트·태그 저장은 다른 기기와 같은 동기화 API(PUT /api/sync/{kind}/{guid})를 쓴다.
클리퍼는 전체 동기화를 하지 않으므로, 고르기 목록만 가볍게 따로 준다.
"""
from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends

from . import db
from .deps import User, conn, current_user

router = APIRouter(prefix="/api/clip")


@router.get("/targets")
def targets(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.read(c):
        rows = c.execute(
            "select kind, guid, data from sync_entities where user_id = ? and kind in ('notebook', 'tag')", (user.id,)
        ).fetchall()
    notebooks, tags = [], []
    for r in rows:
        try:
            d = json.loads(r["data"])
        except ValueError:
            continue
        name = str(d.get("name") or "").strip()
        if not name:
            continue
        if r["kind"] == "notebook":
            notebooks.append({"guid": r["guid"], "name": name, "stack": d.get("stack") or None, "isDefault": bool(d.get("isDefault"))})
        else:
            tags.append({"guid": r["guid"], "name": name})
    notebooks.sort(key=lambda n: ((n["stack"] or "").lower(), n["name"].lower()))
    tags.sort(key=lambda t: t["name"].lower())
    return {"notebooks": notebooks, "tags": tags}
