"""노트 속 @멘션 (편집기 추가 요소).

GET  /api/notes/{owner}/{guid}/people     이 노트를 볼 수 있는 사람 (주인 · 노트 공유 · 노트북 공유) — @ 목록에 쓴다
POST /api/notes/{owner}/{guid}/mentions   {email} 그 사람에게 '언급했다'는 메일 알림

멘션은 본문에 {"type": "mention", "attrs": {"id": email, "label": 이름}} 으로 들어가고 평소처럼 동기화된다.
알림은 노트를 지금 볼 수 있는 사람에게만 보낸다(볼 수 없는 사람에게 노트 제목이 새지 않게).
메일 서버가 없으면 보내지 않고 notified=false를 돌려준다.
"""
from __future__ import annotations

import json
import sqlite3

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db, mailer
from .config import Settings
from .deps import RateLimiter, User, conn, current_user, settings
from .sharing import access, note_row, require
from .sync import check_guid

router = APIRouter(prefix="/api")

READERS = ("owner", "full", "modify", "read")
mention_limit = RateLimiter(30, 60 * 60)


def _people(c: sqlite3.Connection, owner: str, guid: str) -> list[dict]:
    row = note_row(c, owner, guid)
    nb = json.loads(row["data"]).get("notebookGuid") if row else None
    out: dict[str, str] = {}
    o = c.execute("select email from users where id = ?", (owner,)).fetchone()
    if o:
        out[o["email"]] = "owner"
    for r in c.execute("select email, permission from note_shares where owner_id = ? and note_guid = ?", (owner, guid)):
        out.setdefault(r["email"], r["permission"])
    if nb:
        for r in c.execute("select email, permission from notebook_shares where owner_id = ? and notebook_guid = ?", (owner, nb)):
            out.setdefault(r["email"], r["permission"])
        # 노트북이 든 스페이스의 주인·멤버
        for r in c.execute(
            """
            select u.email as email, 'full' as permission from space_notebooks sn join spaces s on s.id = sn.space_id join users u on u.id = s.owner_id
             where sn.owner_id = ? and sn.notebook_guid = ?
            union all
            select m.email, m.role from space_notebooks sn join space_members m on m.space_id = sn.space_id
             where sn.owner_id = ? and sn.notebook_guid = ?
            """,
            (owner, nb, owner, nb),
        ):
            out.setdefault(r["email"], r["permission"])
    return [{"email": e, "role": role} for e, role in sorted(out.items())]


@router.get("/notes/{owner}/{guid}/people")
def people(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        require(c, owner, guid, user, READERS)
        return _people(c, owner, guid)


class MentionIn(BaseModel):
    email: str


@router.post("/notes/{owner}/{guid}/mentions")
def mention(owner: str, guid: str, body: MentionIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid = check_guid(owner), check_guid(guid)
    email = body.email.strip().lower()
    with db.read(c):
        require(c, owner, guid, user, READERS)
        r = c.execute("select id, email, email_confirmed_at from users where lower(email) = ?", (email,)).fetchone()
        # 노트를 볼 수 없는 사람(또는 없는 계정)이면 알리지 않는다 — 어느 쪽인지도 밝히지 않는다
        target = User(r["id"], r["email"], r["email_confirmed_at"] is not None, "") if r else None
        can_see = target is not None and access(c, owner, guid, target) is not None
        row = note_row(c, owner, guid)
        title = (json.loads(row["data"]).get("title") or "제목 없음") if row else "제목 없음"
    if not can_see:
        raise HTTPException(403, "이 노트를 볼 수 없는 사람입니다. 먼저 노트를 공유하세요.")
    if target.id == user.id:
        return {"notified": False}
    mention_limit.check(user.id)
    if not (mailer.configured(s) or s.mail_outbox):
        return {"notified": False}
    link = f"\n\n{s.public_url}/?note={guid}" if s.public_url and owner == target.id else (f"\n\n{s.public_url}/" if s.public_url else "")
    mailer.send(s, target.email, f"[note] '{title}'에서 회원님을 언급했습니다", f"{user.email} 님이 '{title}' 노트에서 회원님을 언급했습니다.{link}")
    return {"notified": True}
