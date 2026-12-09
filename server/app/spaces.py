"""스페이스: 여러 사람이 같이 쓰는 공간 (팀 공간).

스페이스에는 멤버(이메일 + 권한 read/modify/full)와 노트북, 고정한 노트, 설명이 있다.
스페이스에 넣은 노트북은 멤버 모두에게 멤버 권한으로 열린다(sharing.space_permission). 노트북은 여전히
주인의 계정에 있고, 주인이 스페이스에서 빼면 멤버는 더 볼 수 없다. 스페이스 주인은 늘 full이다.

GET    /api/spaces                         내가 주인이거나 멤버인 스페이스
POST   /api/spaces                         {name, description} 만들기
GET    /api/spaces/{id}                    자세히 (멤버·노트북·고정 노트·최근 노트)
PATCH  /api/spaces/{id}                    {name?, description?} (full)
DELETE /api/spaces/{id}                    (주인만) — 노트북·노트는 지워지지 않는다
PUT    /api/spaces/{id}/members            {email, role} (full)
DELETE /api/spaces/{id}/members?email=     (full, 또는 스스로 나가기)
POST   /api/spaces/{id}/notebooks          {owner, guid} 노트북 넣기 (스페이스 modify 이상 + 그 노트북 주인 또는 full)
DELETE /api/spaces/{id}/notebooks?owner=&guid=   빼기 (스페이스 full, 또는 노트북 주인)
POST   /api/spaces/{id}/pins               {owner, guid} 노트 고정 (modify 이상, 스페이스 안 노트만)
DELETE /api/spaces/{id}/pins?owner=&guid=
"""
from __future__ import annotations

import json
import secrets
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db
from .deps import User, conn, current_user
from .nbshare import nb_access, nb_name
from .security import now_ms
from .sharing import EMAIL_RE, NO_PERMISSION, PERSON, RANK, is_active, owner_email
from .sync import check_guid

router = APIRouter(prefix="/api/spaces")

MAX_SPACES = 50
MAX_MEMBERS = 100
MAX_NOTEBOOKS = 100
MAX_PINS = 30
NO_SPACE = "이 스페이스를 볼 권한이 없습니다."


def _sid(v: str) -> str:
    if not v or len(v) > 40 or not all(ch.isalnum() or ch in "-_" for ch in v):
        raise HTTPException(404, "없는 스페이스입니다.")
    return v


def role_of(c: sqlite3.Connection, sid: str, user: User) -> str | None:
    """owner / full / modify / read / None"""
    s = c.execute("select owner_id from spaces where id = ?", (sid,)).fetchone()
    if s is None:
        return None
    if s["owner_id"] == user.id:
        return "owner"
    if not user.confirmed_email:
        return None
    m = c.execute("select role from space_members where space_id = ? and email = ?", (sid, user.confirmed_email)).fetchone()
    return m["role"] if m else None


def need(c: sqlite3.Connection, sid: str, user: User, at_least: str) -> str:
    r = role_of(c, sid, user)
    if r is None:
        raise HTTPException(403, NO_SPACE)
    if r != "owner" and RANK[r] < RANK[at_least]:
        raise HTTPException(403, NO_PERMISSION)
    return r


def _clean_name(v: str) -> str:
    n = " ".join(v.split())
    if not n:
        raise HTTPException(422, "스페이스 이름을 넣어 주세요.")
    if len(n) > 100:
        raise HTTPException(422, "스페이스 이름은 100자까지입니다.")
    return n


def _clean_desc(v: str) -> str:
    d = v.strip()
    if len(d) > 2000:
        raise HTTPException(422, "설명은 2000자까지입니다.")
    return d


def _note(c: sqlite3.Connection, owner: str, guid: str) -> dict[str, Any] | None:
    r = c.execute("select data from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)).fetchone()
    return json.loads(r["data"]) if r else None


def _summary(c: sqlite3.Connection, row: sqlite3.Row, user: User) -> dict[str, Any]:
    sid = row["id"]
    return {
        "id": sid,
        "name": row["name"],
        "description": row["description"],
        "ownerEmail": owner_email(c, row["owner_id"]),
        "role": role_of(c, sid, user),
        "members": c.execute("select count(*) from space_members where space_id = ?", (sid,)).fetchone()[0] + 1,
        "notebooks": c.execute("select count(*) from space_notebooks where space_id = ?", (sid,)).fetchone()[0],
        "updated": row["updated_at"],
    }


@router.get("")
def list_spaces(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.read(c):
        rows = c.execute(
            """
            select distinct s.* from spaces s left join space_members m on m.space_id = s.id
             where s.owner_id = ? or m.email = ?
             order by s.name collate nocase
            """,
            (user.id, user.confirmed_email or "\x00"),
        ).fetchall()
        return [_summary(c, r, user) for r in rows]


class SpaceIn(BaseModel):
    name: str
    description: str = ""


@router.post("")
def create_space(body: SpaceIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    name, desc = _clean_name(body.name), _clean_desc(body.description)
    with db.write(c):
        if c.execute("select count(*) from spaces where owner_id = ?", (user.id,)).fetchone()[0] >= MAX_SPACES:
            raise HTTPException(422, f"스페이스는 {MAX_SPACES}개까지 만들 수 있습니다.")
        sid = secrets.token_urlsafe(12)
        t = now_ms()
        c.execute("insert into spaces (id, owner_id, name, description, created_at, updated_at) values (?, ?, ?, ?, ?, ?)", (sid, user.id, name, desc, t, t))
        row = c.execute("select * from spaces where id = ?", (sid,)).fetchone()
        return _summary(c, row, user)


@router.get("/{sid}")
def get_space(sid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    with db.read(c):
        role = need(c, sid, user, "read")
        s = c.execute("select * from spaces where id = ?", (sid,)).fetchone()
        members = [{"email": owner_email(c, s["owner_id"]), "role": "owner"}] + [
            {"email": m["email"], "role": m["role"]}
            for m in c.execute("select email, role from space_members where space_id = ? order by created_at, rowid", (sid,))
        ]
        notebooks = []
        recent: list[dict[str, Any]] = []
        nb_keys: set[tuple[str, str]] = set()
        for r in c.execute("select owner_id, notebook_guid from space_notebooks where space_id = ? order by created_at", (sid,)).fetchall():
            o, nb = r["owner_id"], r["notebook_guid"]
            name = nb_name(c, o, nb)
            if not name and c.execute("select 1 from sync_entities where user_id = ? and kind = 'notebook' and guid = ?", (o, nb)).fetchone() is None:
                continue  # 주인이 지운 노트북
            nb_keys.add((o, nb))
            count = 0
            for e in c.execute("select guid, data from sync_entities where user_id = ? and kind = 'note'", (o,)):
                d = json.loads(e["data"])
                if d.get("notebookGuid") != nb or not is_active(d):
                    continue
                count += 1
                recent.append({"owner": o, "guid": e["guid"], "title": d.get("title") or "", "updated": d.get("updated") or 0,
                               "snippet": (d.get("contentText") or "")[:160], "notebook": name, "editedBy": (d.get("attributes") or {}).get("lastEditedBy")})
            notebooks.append({"owner": o, "guid": nb, "name": name, "ownerEmail": owner_email(c, o), "notes": count, "mine": o == user.id})
        recent.sort(key=lambda x: x["updated"], reverse=True)
        pins = []
        for p in c.execute("select owner_id, note_guid from space_pins where space_id = ? order by created_at", (sid,)).fetchall():
            d = _note(c, p["owner_id"], p["note_guid"])
            if d and is_active(d) and (p["owner_id"], d.get("notebookGuid")) in nb_keys:
                pins.append({"owner": p["owner_id"], "guid": p["note_guid"], "title": d.get("title") or "", "snippet": (d.get("contentText") or "")[:160], "updated": d.get("updated") or 0})
        return {
            "id": sid, "name": s["name"], "description": s["description"], "role": role, "ownerEmail": owner_email(c, s["owner_id"]),
            "members": members, "notebooks": notebooks, "pins": pins, "recent": recent[:30],
        }


class SpacePatch(BaseModel):
    name: str | None = None
    description: str | None = None


@router.patch("/{sid}")
def patch_space(sid: str, body: SpacePatch, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    with db.write(c):
        need(c, sid, user, "full")
        if body.name is not None:
            c.execute("update spaces set name = ?, updated_at = ? where id = ?", (_clean_name(body.name), now_ms(), sid))
        if body.description is not None:
            c.execute("update spaces set description = ?, updated_at = ? where id = ?", (_clean_desc(body.description), now_ms(), sid))
    return {"ok": True}


@router.delete("/{sid}")
def delete_space(sid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    with db.write(c):
        if need(c, sid, user, "full") != "owner":
            raise HTTPException(403, "스페이스는 만든 사람만 지울 수 있습니다.")
        c.execute("delete from spaces where id = ?", (sid,))
    return {"ok": True}


class MemberIn(BaseModel):
    email: str
    role: str


@router.put("/{sid}/members")
def put_member(sid: str, body: MemberIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    em = body.email.strip().lower()
    if body.role not in PERSON:
        raise HTTPException(422, f"알 수 없는 권한: {body.role}")
    with db.write(c):
        need(c, sid, user, "full")
        if not EMAIL_RE.match(em) or len(em) > 320:
            raise HTTPException(422, "이메일 주소가 올바르지 않습니다.")
        owner = c.execute("select owner_id from spaces where id = ?", (sid,)).fetchone()["owner_id"]
        if em == owner_email(c, owner).lower():
            raise HTTPException(422, "스페이스를 만든 사람은 이미 멤버입니다.")
        if c.execute("select 1 from space_members where space_id = ? and email = ?", (sid, em)).fetchone():
            c.execute("update space_members set role = ? where space_id = ? and email = ?", (body.role, sid, em))
        else:
            if c.execute("select count(*) from space_members where space_id = ?", (sid,)).fetchone()[0] >= MAX_MEMBERS:
                raise HTTPException(422, f"한 스페이스는 {MAX_MEMBERS}명까지입니다.")
            c.execute("insert into space_members (space_id, email, role, invited_by, created_at) values (?, ?, ?, ?, ?)", (sid, em, body.role, user.id, now_ms()))
        c.execute("update spaces set updated_at = ? where id = ?", (now_ms(), sid))
    return {"ok": True}


@router.delete("/{sid}/members")
def remove_member(sid: str, email: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    em = email.strip().lower()
    with db.write(c):
        r = role_of(c, sid, user)
        if r is None:
            raise HTTPException(403, NO_SPACE)
        if r not in ("owner", "full") and em != (user.confirmed_email or ""):
            raise HTTPException(403, NO_PERMISSION)
        c.execute("delete from space_members where space_id = ? and email = ?", (sid, em))
    return {"ok": True}


class NotebookRef(BaseModel):
    owner: str
    guid: str


@router.post("/{sid}/notebooks")
def add_notebook(sid: str, body: NotebookRef, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    owner, nb = check_guid(body.owner), check_guid(body.guid)
    with db.write(c):
        need(c, sid, user, "modify")
        if nb_access(c, owner, nb, user) not in ("owner", "full"):
            raise HTTPException(403, "내 노트북이나 초대 권한이 있는 노트북만 넣을 수 있습니다.")
        if c.execute("select count(*) from space_notebooks where space_id = ?", (sid,)).fetchone()[0] >= MAX_NOTEBOOKS:
            raise HTTPException(422, f"한 스페이스에는 노트북을 {MAX_NOTEBOOKS}개까지 넣을 수 있습니다.")
        c.execute(
            "insert or ignore into space_notebooks (space_id, owner_id, notebook_guid, added_by, created_at) values (?, ?, ?, ?, ?)",
            (sid, owner, nb, user.id, now_ms()),
        )
        c.execute("update spaces set updated_at = ? where id = ?", (now_ms(), sid))
    return {"ok": True}


@router.delete("/{sid}/notebooks")
def remove_notebook(sid: str, owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    owner, nb = check_guid(owner), check_guid(guid)
    with db.write(c):
        r = role_of(c, sid, user)
        if r is None:
            raise HTTPException(403, NO_SPACE)
        if r not in ("owner", "full") and owner != user.id:
            raise HTTPException(403, NO_PERMISSION)
        c.execute("delete from space_notebooks where space_id = ? and owner_id = ? and notebook_guid = ?", (sid, owner, nb))
    return {"ok": True}


class NoteRef(BaseModel):
    owner: str
    guid: str


@router.post("/{sid}/pins")
def pin_note(sid: str, body: NoteRef, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    owner, guid = check_guid(body.owner), check_guid(body.guid)
    with db.write(c):
        need(c, sid, user, "modify")
        d = _note(c, owner, guid)
        if d is None or not c.execute(
            "select 1 from space_notebooks where space_id = ? and owner_id = ? and notebook_guid = ?", (sid, owner, d.get("notebookGuid") or "")
        ).fetchone():
            raise HTTPException(422, "이 스페이스의 노트북에 든 노트만 고정할 수 있습니다.")
        if c.execute("select count(*) from space_pins where space_id = ?", (sid,)).fetchone()[0] >= MAX_PINS:
            raise HTTPException(422, f"고정 노트는 {MAX_PINS}개까지입니다.")
        c.execute("insert or ignore into space_pins (space_id, owner_id, note_guid, created_at) values (?, ?, ?, ?)", (sid, owner, guid, now_ms()))
    return {"ok": True}


@router.delete("/{sid}/pins")
def unpin_note(sid: str, owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    sid = _sid(sid)
    owner, guid = check_guid(owner), check_guid(guid)
    with db.write(c):
        need(c, sid, user, "modify")
        c.execute("delete from space_pins where space_id = ? and owner_id = ? and note_guid = ?", (sid, owner, guid))
    return {"ok": True}
