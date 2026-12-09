"""작업 담당자.

작업(task)은 만든 사람 계정의 동기화 객체이고, 담당자는 task.assignee = {"email", "name"?} 로 들어간다.
- 맡긴 사람: 작업을 동기화한 뒤 POST /api/tasks/{guid}/notify-assignee 로 담당자에게 메일 알림
- 담당자: GET /api/tasks/assigned-to-me 로 남이 맡긴 작업을 보고,
  POST /api/tasks/{owner}/{guid}/complete 로 끝냄 표시(반복 작업은 화면이 계산한 다음 마감을 같이 보냄)
담당자가 바꿀 수 있는 것은 완료 상태(와 반복 작업의 다음 마감)뿐이다.
"""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db, mailer
from .config import Settings
from .deps import RateLimiter, User, conn, current_user, settings
from .security import now_ms
from .sharing import access, note_row, owner_email
from .sync import bump_usn, check_guid

router = APIRouter(prefix="/api/tasks")

notify_limit = RateLimiter(30, 60 * 60)


def _task(c: sqlite3.Connection, owner: str, guid: str) -> sqlite3.Row | None:
    return c.execute("select usn, data from sync_entities where user_id = ? and kind = 'task' and guid = ?", (owner, guid)).fetchone()


def _assignee_email(d: dict[str, Any]) -> str:
    a = d.get("assignee")
    return str(a.get("email") or "").strip().lower() if isinstance(a, dict) else ""


@router.get("/assigned-to-me")
def assigned_to_me(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    em = user.confirmed_email
    if not em:
        return []
    out = []
    with db.read(c):
        rows = c.execute(
            "select user_id, guid, data from sync_entities where kind = 'task' and user_id <> ? and lower(json_extract(data, '$.assignee.email')) = ?",
            (user.id, em),
        ).fetchall()
        for r in rows:
            d = json.loads(r["data"])
            note_guid = d.get("noteGuid")
            note = None
            if note_guid and access(c, r["user_id"], note_guid, user):
                nr = note_row(c, r["user_id"], note_guid)
                note = {"guid": note_guid, "title": json.loads(nr["data"]).get("title") or "제목 없음"} if nr else None
            out.append({
                "owner": r["user_id"], "ownerEmail": owner_email(c, r["user_id"]), "guid": r["guid"],
                "title": d.get("title") or "", "description": d.get("description") or "",
                "due": d.get("due"), "dueAllDay": bool(d.get("dueAllDay")), "repeat": d.get("repeat"),
                "flagged": bool(d.get("flagged")), "priority": d.get("priority"), "completed": d.get("completed"),
                "note": note, "updated": d.get("updated") or 0,
            })
    out.sort(key=lambda x: (x["completed"] is not None, x["due"] is None, x["due"] or 0, -x["updated"]))
    return out


class CompleteIn(BaseModel):
    done: bool
    # 반복 작업을 끝냈을 때 다음 회차 마감 (화면이 그 사람 시간대로 계산)
    nextDue: int | None = None


@router.post("/{owner}/{guid}/complete")
def complete(owner: str, guid: str, body: CompleteIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.write(c):
        r = _task(c, owner, guid)
        if r is None:
            raise HTTPException(404, "없는 작업입니다.")
        d = json.loads(r["data"])
        if owner != user.id and (not user.confirmed_email or _assignee_email(d) != user.confirmed_email):
            raise HTTPException(403, "나에게 맡겨진 작업이 아닙니다.")
        t = now_ms()
        if not body.done:
            d["completed"] = None
        elif d.get("repeat") and d.get("due") is not None and body.nextDue is not None:
            if body.nextDue <= int(d["due"]):
                raise HTTPException(422, "다음 마감이 올바르지 않습니다.")
            d["due"] = int(body.nextDue)
            d["completed"] = None
        else:
            d["completed"] = t
        d["updated"] = t
        n = bump_usn(c, owner)
        c.execute("update sync_entities set usn = ?, data = ? where user_id = ? and kind = 'task' and guid = ?",
                  (n, json.dumps(d, ensure_ascii=False, separators=(",", ":")), owner, guid))
    return {"ok": True, "usn": n, "completed": d["completed"], "due": d.get("due")}


@router.post("/{guid}/notify-assignee")
def notify_assignee(guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    """동기화된 내 작업의 담당자에게 '작업을 맡겼다'는 메일. 메일 서버가 없으면 notified=false"""
    guid = check_guid(guid)
    with db.read(c):
        r = _task(c, user.id, guid)
        if r is None:
            raise HTTPException(404, "작업을 먼저 동기화하세요.")
        d = json.loads(r["data"])
        em = _assignee_email(d)
        if not em:
            raise HTTPException(422, "담당자가 없습니다.")
        target = c.execute("select id, email, email_confirmed_at from users where lower(email) = ?", (em,)).fetchone()
        note_title = None
        if d.get("noteGuid"):
            nr = note_row(c, user.id, d["noteGuid"])
            note_title = json.loads(nr["data"]).get("title") if nr else None
    if target is None or target["id"] == user.id:
        return {"notified": False, "account": target is not None}
    notify_limit.check(user.id)
    if not (mailer.configured(s) or s.mail_outbox):
        return {"notified": False, "account": True}
    title = d.get("title") or "작업"
    where = f" ('{note_title or '제목 없음'}' 노트)" if d.get("noteGuid") else ""
    link = f"\n\n{s.public_url}/" if s.public_url else ""
    mailer.send(s, target["email"], f"[note] 작업 '{title}'을(를) 맡았습니다",
                f"{user.email} 님이 작업 '{title}'{where}을(를) 회원님에게 맡겼습니다.\n작업 화면의 '나에게 맡겨진 작업'에서 볼 수 있습니다.{link}")
    return {"notified": True, "account": True}
