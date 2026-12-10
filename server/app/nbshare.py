"""노트북 공유 (구현 명세 ③ §6)

노트북을 사람에게 공유하면 그 안의 모든 노트(나중에 넣는 노트 포함)를 같은 권한으로 연다.
권한: read(보기) / modify(편집 + 새 노트 만들기) / full(편집 + 다른 사람 초대). 링크 공유는 노트 단위만 둔다.
노트 하나의 권한은 노트 공유와 노트북 공유 가운데 큰 쪽이다 (sharing.access).
받은 사람이 만든 노트는 노트북 주인의 계정에 생기고, 주인의 기기들은 평소 동기화로 받는다.
"""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db
from .deps import User, conn, current_user
from .security import now_ms
from .sharing import EMAIL_RE, MAX_PEOPLE, NO_PERMISSION, NOTE_SUMMARY, PERSON, RANK, owner_email, space_permission
from .sync import bump_usn, check_guid

router = APIRouter(prefix="/api")

NO_NB_ACCESS = "이 노트북을 열 권한이 없습니다."
EMPTY_DOC = {"type": "doc", "content": [{"type": "paragraph"}]}


def notebook_row(c: sqlite3.Connection, owner: str, nb: str) -> sqlite3.Row | None:
    return c.execute("select usn, data from sync_entities where user_id = ? and kind = 'notebook' and guid = ?", (owner, nb)).fetchone()


def nb_access(c: sqlite3.Connection, owner: str, nb: str, user: User | None) -> str | None:
    """owner / full / modify / read / None"""
    if user is None or notebook_row(c, owner, nb) is None:
        return None
    if owner == user.id:
        return "owner"
    if user.confirmed_email is None:
        return None
    r = c.execute(
        "select permission from notebook_shares where owner_id = ? and notebook_guid = ? and email = ?", (owner, nb, user.confirmed_email)
    ).fetchone()
    best = r["permission"] if r else None
    sp = space_permission(c, owner, nb, user)
    if sp and (best is None or RANK[sp] > RANK[best]):
        best = sp
    return best


def nb_require(c: sqlite3.Connection, owner: str, nb: str, user: User, need: tuple[str, ...]) -> str:
    a = nb_access(c, owner, nb, user)
    if a is None:
        raise HTTPException(403, NO_NB_ACCESS)
    if a not in need:
        raise HTTPException(403, NO_PERMISSION)
    return a


def nb_name(c: sqlite3.Connection, owner: str, nb: str) -> str:
    row = notebook_row(c, owner, nb)
    return json.loads(row["data"]).get("name") or "" if row else ""


# ───── 공유 설정 ─────


@router.get("/notebooks/{owner}/{nb}/share")
def nb_share_info(owner: str, nb: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, nb = check_guid(owner), check_guid(nb)
    with db.read(c):
        role = nb_require(c, owner, nb, user, ("owner", "full"))
        people = c.execute(
            "select email, permission from notebook_shares where owner_id = ? and notebook_guid = ? order by created_at, rowid", (owner, nb)
        ).fetchall()
        return {
            "role": role,
            "ownerEmail": owner_email(c, owner),
            "name": nb_name(c, owner, nb),
            "link": None,
            "people": [{"email": p["email"], "permission": p["permission"]} for p in people],
        }


class InviteIn(BaseModel):
    email: str
    permission: str


@router.put("/notebooks/{owner}/{nb}/share/people")
def nb_invite(owner: str, nb: str, body: InviteIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, nb = check_guid(owner), check_guid(nb)
    em = body.email.strip().lower()
    if body.permission not in PERSON:
        raise HTTPException(422, f"알 수 없는 권한: {body.permission}")
    with db.write(c):
        nb_require(c, owner, nb, user, ("owner", "full"))
        if not EMAIL_RE.match(em) or len(em) > 320:
            raise HTTPException(422, "이메일 주소가 올바르지 않습니다.")
        if em == owner_email(c, owner):
            raise HTTPException(422, "노트북 주인은 초대할 수 없습니다.")
        key = (owner, nb, em)
        if c.execute("select 1 from notebook_shares where owner_id = ? and notebook_guid = ? and email = ?", key).fetchone():
            c.execute("update notebook_shares set permission = ? where owner_id = ? and notebook_guid = ? and email = ?", (body.permission, *key))
        else:
            count = c.execute("select count(*) from notebook_shares where owner_id = ? and notebook_guid = ?", (owner, nb)).fetchone()[0]
            if count >= MAX_PEOPLE:
                raise HTTPException(422, f"한 노트북은 {MAX_PEOPLE}명까지 공유할 수 있습니다.")
            c.execute(
                "insert into notebook_shares (owner_id, notebook_guid, email, permission, invited_by, created_at) values (?, ?, ?, ?, ?, ?)",
                (*key, body.permission, user.id, now_ms()),
            )
    return {"ok": True}


@router.delete("/notebooks/{owner}/{nb}/share/people")
def nb_remove(owner: str, nb: str, email: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """공유 끊기 (설정 권한이 있거나, 받은 사람이 스스로 나갈 때)"""
    owner, nb = check_guid(owner), check_guid(nb)
    em = email.strip().lower()
    with db.write(c):
        a = nb_access(c, owner, nb, user)
        if a is None or (a not in ("owner", "full") and em != user.confirmed_email):
            raise HTTPException(403, NO_PERMISSION)
        c.execute("delete from notebook_shares where owner_id = ? and notebook_guid = ? and email = ?", (owner, nb, em))
    return {"ok": True}


@router.get("/shares/mine-notebooks")
def my_shared_notebooks(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """내가 공유해 둔 노트북 guid 목록 (사이드바 '공유 중' 표시용)"""
    rows = c.execute("select distinct notebook_guid from notebook_shares where owner_id = ?", (user.id,)).fetchall()
    return [r[0] for r in rows]


# ───── 받은 사람 ─────


@router.get("/shares/notebooks-with-me")
def notebooks_with_me(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    em = user.confirmed_email
    if em is None:
        return []
    rows = c.execute(
        """
        select s.owner_id, u.email as owner_email, s.notebook_guid, s.permission, e.data
          from notebook_shares s
          join sync_entities e on e.user_id = s.owner_id and e.kind = 'notebook' and e.guid = s.notebook_guid
          join users u on u.id = s.owner_id
         where s.email = ? and s.owner_id <> ?
         order by s.created_at
        """,
        (em, user.id),
    ).fetchall()
    return [
        {"owner": r["owner_id"], "ownerEmail": r["owner_email"], "guid": r["notebook_guid"], "permission": r["permission"],
         "name": json.loads(r["data"]).get("name") or ""}
        for r in rows
    ]


def notebook_notes(c: sqlite3.Connection, owner: str, nb: str) -> list[sqlite3.Row]:
    """노트북 안의 (휴지통이 아닌) 노트 요약. 색인 sync_entities_note_nb로 그 노트북 노트만 읽는다"""
    return [
        r for r in c.execute(
            f"select e.guid, {NOTE_SUMMARY} from sync_entities e"
            " where e.user_id = ? and e.kind = 'note' and json_extract(e.data, '$.notebookGuid') = ?",
            (owner, nb),
        )
        if r["active"] != 0
    ]


def note_items(c: sqlite3.Connection, owner: str, nb: str) -> list[dict[str, Any]]:
    out = [{"guid": r["guid"], "title": r["title"], "updated": r["updated"], "snippet": r["snippet"] or ""} for r in notebook_notes(c, owner, nb)]
    out.sort(key=lambda x: x["updated"] or 0, reverse=True)
    return out


@router.get("/notebooks/{owner}/{nb}")
def nb_get(owner: str, nb: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """공유받은 노트북의 노트 목록 (휴지통 노트는 빼고)"""
    owner, nb = check_guid(owner), check_guid(nb)
    with db.read(c):
        a = nb_require(c, owner, nb, user, ("owner", "full", "modify", "read"))
        return {"permission": a, "ownerEmail": owner_email(c, owner), "name": nb_name(c, owner, nb), "notes": note_items(c, owner, nb)}


class NewNoteIn(BaseModel):
    guid: str
    title: str = ""


@router.post("/notebooks/{owner}/{nb}/notes")
def nb_new_note(owner: str, nb: str, body: NewNoteIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """받은 사람이 공유 노트북에 새 노트 만들기 (편집 권한 이상). 노트는 노트북 주인의 계정에 생긴다."""
    owner, nb, guid = check_guid(owner), check_guid(nb), check_guid(body.guid)
    title = body.title.strip()[:255]
    with db.write(c):
        nb_require(c, owner, nb, user, ("owner", "full", "modify"))
        if c.execute("select 1 from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)).fetchone():
            raise HTTPException(409, "이미 있는 노트입니다.")
        t = now_ms()
        note = {
            "guid": guid, "notebookGuid": nb, "title": title, "content": EMPTY_DOC, "contentText": "",
            "contentHash": "d41d8cd98f00b204e9800998ecf8427e", "contentLength": 0, "created": t, "updated": t,
            "deleted": None, "active": True, "tagGuids": [], "attributes": {"lastEditedBy": user.confirmed_email or user.email},
            "hasTodo": False, "hasCheckedTodo": False, "hasUncheckedTodo": False, "todoDone": 0, "todoTotal": 0, "resources": [],
        }
        n = bump_usn(c, owner)
        c.execute(
            "insert into sync_entities (user_id, kind, guid, usn, data) values (?, 'note', ?, ?, ?)",
            (owner, guid, n, db.dumps(note)),
        )
        c.execute("delete from sync_expunged where user_id = ? and kind = 'note' and guid = ?", (owner, guid))
    return {"guid": guid, "usn": n}
