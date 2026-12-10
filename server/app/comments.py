"""노트 댓글 (구현 명세 ② 링크·댓글, 계획서 3단계).

GET    /api/notes/{owner}/{guid}/comments            댓글 목록 (오래된 순, 답글 포함)
POST   /api/notes/{owner}/{guid}/comments            새 댓글 {body, quote?, parentId?}
PUT    /api/notes/{owner}/{guid}/comments/{id}       내 댓글 고치기 {body}
PUT    /api/notes/{owner}/{guid}/comments/{id}/resolved   해결·다시 열기 {resolved}
DELETE /api/notes/{owner}/{guid}/comments/{id}       지우기 (쓴 사람 또는 노트 주인). 첫 댓글을 지우면 답글도
POST   /api/notes/{owner}/{guid}/reactions           이모지 반응 켜고 끄기 {emoji, quote? | commentId?} → {on}
                                                     (Evernote 떠 있는 툴바 'Reaction'과 댓글 머리 ☺+). 목록은 댓글 목록의 reactions

누가: 노트를 볼 수 있는 사람(주인, 공유받은 사람)은 모두 보고 쓸 수 있다 — 댓글은 노트 본문을 바꾸지 않으므로
보기 권한도 의견을 남길 수 있게 했다(추정). 해결은 편집 이상 권한이나 그 댓글을 쓴 사람.
댓글은 본문과 따로 저장한다. quote는 댓글을 단 글(본문을 고치지 않으려고 표시는 하지 않고, 화면이 찾아서 보여 준다).
실시간: 노트 알림(/events)의 "comments" 값이 바뀌면 화면이 목록을 다시 읽는다.
메일: SMTP가 설정돼 있으면 노트 주인과 그 대화에 참여한 사람에게 새 댓글을 알린다(쓴 사람 제외).
"""
from __future__ import annotations

import json
import sqlite3
import unicodedata
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db, mailer
from .config import Settings
from .deps import User, conn, current_user, settings
from .security import now_ms
from .sharing import NO_PERMISSION, access, note_row, require
from .sync import check_guid

router = APIRouter(prefix="/api")

READERS = ("owner", "full", "modify", "read")
EDITORS = ("owner", "full", "modify")
MAX_BODY = 5000
MAX_QUOTE = 500
MAX_PER_NOTE = 1000
MAX_REACTIONS = 2000
MAX_EMOJI = 16


def _row(r: sqlite3.Row, me: str) -> dict:
    return {
        "id": r["id"],
        "parentId": r["parent_id"],
        "authorEmail": r["author_email"],
        "mine": r["author_id"] == me,
        "quote": r["quote"],
        "body": r["body"],
        "created": r["created"],
        "updated": r["updated"],
        "resolved": r["resolved_at"] is not None,
        "resolvedBy": r["resolved_by"],
    }


def _get(c: sqlite3.Connection, owner: str, guid: str, cid: str) -> sqlite3.Row:
    r = c.execute("select * from note_comments where id = ? and owner_id = ? and note_guid = ?", (cid, owner, guid)).fetchone()
    if r is None:
        raise HTTPException(404, "댓글이 없습니다. 이미 지워졌을 수 있습니다.")
    return r


def _reaction(r: sqlite3.Row, me: str) -> dict:
    return {
        "id": r["id"],
        "commentId": r["comment_id"],
        "quote": r["quote"],
        "emoji": r["emoji"],
        "authorEmail": r["author_email"],
        "mine": r["author_id"] == me,
        "created": r["created"],
    }


def state(c: sqlite3.Connection, owner: str, guid: str) -> str:
    """바뀌었는지 알리는 값 (개수·마지막 변경 시각, 반응 개수·마지막 시각)"""
    r = c.execute("select count(*) n, coalesce(max(updated), 0) u from note_comments where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()
    x = c.execute("select count(*) n, coalesce(max(created), 0) u from note_reactions where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()
    return f"{r['n']}:{r['u']}:{x['n']}:{x['u']}"


def forget(c: sqlite3.Connection, owner: str, guid: str) -> None:
    """노트를 영구 삭제하면 댓글·반응도"""
    c.execute("delete from note_comments where owner_id = ? and note_guid = ?", (owner, guid))
    c.execute("delete from note_reactions where owner_id = ? and note_guid = ?", (owner, guid))


@router.get("/notes/{owner}/{guid}/comments")
def list_comments(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        role = require(c, owner, guid, user, READERS)
        rows = c.execute("select * from note_comments where owner_id = ? and note_guid = ? order by created, rowid", (owner, guid)).fetchall()
        reacts = c.execute("select * from note_reactions where owner_id = ? and note_guid = ? order by created, rowid", (owner, guid)).fetchall()
    return {
        "role": role,
        "canResolve": role in EDITORS,
        "comments": [_row(r, user.id) for r in rows],
        "reactions": [_reaction(r, user.id) for r in reacts],
    }


class CommentIn(BaseModel):
    body: str
    quote: str | None = None
    parentId: str | None = None


def _clean_body(body: str) -> str:
    b = body.strip()
    if not b:
        raise HTTPException(422, "댓글 내용을 적어 주세요.")
    if len(b) > MAX_BODY:
        raise HTTPException(422, f"댓글은 {MAX_BODY:,}자까지 쓸 수 있습니다.")
    return b


def _title(c: sqlite3.Connection, owner: str, guid: str) -> str:
    row = note_row(c, owner, guid)
    return (json.loads(row["data"]).get("title") or "제목 없음") if row else "제목 없음"


def _notify(s: Settings, c: sqlite3.Connection, owner: str, guid: str, author: User, body: str, parent: str | None) -> None:
    if not (mailer.configured(s) or s.mail_outbox):  # 메일 서버가 없으면 로그만 쌓이니 보내지 않는다
        return
    ids = {owner}
    if parent:
        for r in c.execute("select author_id from note_comments where (id = ? or parent_id = ?) and author_id is not null", (parent, parent)):
            ids.add(r["author_id"])
    ids.discard(author.id)
    to: set[str] = set()
    for uid in ids:
        r = c.execute("select id, email, email_confirmed_at from users where id = ?", (uid,)).fetchone()
        if r is None:
            continue
        # 지금도 이 노트를 볼 수 있는 사람에게만 (공유가 끊겼거나 이메일이 바뀌어 권한이 없어졌으면 빼기)
        if access(c, owner, guid, User(r["id"], r["email"], r["email_confirmed_at"] is not None, "")) is not None:
            to.add(r["email"])
    to.discard(author.email)
    title = _title(c, owner, guid)
    link = f"\n\n{s.public_url}/" if s.public_url else ""
    for addr in sorted(to):
        mailer.send(s, addr, f"[note] '{title}'에 새 댓글", f"{author.email} 님이 '{title}' 노트에 댓글을 남겼습니다.\n\n{body[:500]}{link}")


@router.post("/notes/{owner}/{guid}/comments")
def add_comment(owner: str, guid: str, body: CommentIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid = check_guid(owner), check_guid(guid)
    text = _clean_body(body.body)
    quote = (body.quote or "").strip()[:MAX_QUOTE] or None
    parent = body.parentId
    now = now_ms()
    with db.write(c):
        require(c, owner, guid, user, READERS)
        if c.execute("select count(*) from note_comments where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()[0] >= MAX_PER_NOTE:
            raise HTTPException(422, f"노트 하나에는 댓글을 {MAX_PER_NOTE:,}개까지 달 수 있습니다.")
        if parent:
            p = _get(c, owner, guid, parent)
            parent = p["parent_id"] or p["id"]  # 답글의 답글은 같은 대화로
            quote = None
            # 해결된 대화에 답하면 다시 연다
            c.execute("update note_comments set resolved_at = null, resolved_by = null, updated = ? where id = ? and resolved_at is not null", (now, parent))
        cid = str(uuid.uuid4())
        c.execute(
            "insert into note_comments (id, owner_id, note_guid, parent_id, author_id, author_email, quote, body, created, updated)"
            " values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (cid, owner, guid, parent, user.id, user.email, quote, text, now, now),
        )
        row = _get(c, owner, guid, cid)
    _notify(s, c, owner, guid, user, text, parent)
    return _row(row, user.id)


class EditIn(BaseModel):
    body: str


@router.put("/notes/{owner}/{guid}/comments/{cid}")
def edit_comment(owner: str, guid: str, cid: str, body: EditIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    text = _clean_body(body.body)
    with db.write(c):
        require(c, owner, guid, user, READERS)
        r = _get(c, owner, guid, cid)
        if r["author_id"] != user.id:
            raise HTTPException(403, "내가 쓴 댓글만 고칠 수 있습니다.")
        c.execute("update note_comments set body = ?, updated = ? where id = ?", (text, now_ms(), cid))
        return _row(_get(c, owner, guid, cid), user.id)


class ResolveIn(BaseModel):
    resolved: bool


@router.put("/notes/{owner}/{guid}/comments/{cid}/resolved")
def resolve_comment(owner: str, guid: str, cid: str, body: ResolveIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.write(c):
        role = require(c, owner, guid, user, READERS)
        r = _get(c, owner, guid, cid)
        top = _get(c, owner, guid, r["parent_id"]) if r["parent_id"] else r
        if role not in EDITORS and top["author_id"] != user.id:
            raise HTTPException(403, NO_PERMISSION)
        c.execute(
            "update note_comments set resolved_at = ?, resolved_by = ?, updated = ? where id = ?",
            (now_ms() if body.resolved else None, user.email if body.resolved else None, now_ms(), top["id"]),
        )
        return _row(_get(c, owner, guid, top["id"]), user.id)


@router.delete("/notes/{owner}/{guid}/comments/{cid}")
def delete_comment(owner: str, guid: str, cid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.write(c):
        role = require(c, owner, guid, user, READERS)
        r = _get(c, owner, guid, cid)
        if r["author_id"] != user.id and role != "owner":
            raise HTTPException(403, "내가 쓴 댓글이나 내 노트의 댓글만 지울 수 있습니다.")
        ids = [x["id"] for x in c.execute("select id from note_comments where id = ? or parent_id = ?", (cid, cid))]
        c.execute("delete from note_comments where id = ? or parent_id = ?", (cid, cid))
        c.executemany("delete from note_reactions where owner_id = ? and note_guid = ? and comment_id = ?", [(owner, guid, i) for i in ids])
    return {"ok": True}


class ReactionIn(BaseModel):
    emoji: str
    quote: str | None = None
    commentId: str | None = None


def _clean_emoji(e: str) -> str:
    """이모지 하나(합친 이모지·피부색·키캡 포함)만 받는다. 글자·숫자·공백·꺾쇠는 거절"""
    e = e.strip()
    keycap = "\u20e3" in e
    ok = bool(e) and len(e) <= MAX_EMOJI and any(unicodedata.category(ch) == "So" or ch == "\u20e3" for ch in e)
    for ch in e:
        cat = unicodedata.category(ch)
        if cat in ("So", "Sk", "Mn", "Me", "Cf") or (keycap and ch in "#*0123456789"):
            continue
        ok = False
    if not ok:
        raise HTTPException(422, "이모지 하나를 골라 주세요.")
    return e


@router.post("/notes/{owner}/{guid}/reactions")
def toggle_reaction(owner: str, guid: str, body: ReactionIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """같은 사람·같은 곳·같은 이모지가 있으면 지우고, 없으면 단다 (켜고 끄기)"""
    owner, guid = check_guid(owner), check_guid(guid)
    emoji = _clean_emoji(body.emoji)
    cid = body.commentId or None
    quote = None if cid else ((body.quote or "").strip()[:MAX_QUOTE] or None)
    if not cid and not quote:
        raise HTTPException(422, "반응을 달 글이나 댓글을 골라 주세요.")
    with db.write(c):
        require(c, owner, guid, user, READERS)
        if cid:
            _get(c, owner, guid, cid)
        where = "owner_id = ? and note_guid = ? and author_id = ? and emoji = ? and " + ("comment_id = ?" if cid else "comment_id is null and quote = ?")
        args = (owner, guid, user.id, emoji, cid or quote)
        old = c.execute(f"select id from note_reactions where {where}", args).fetchone()
        if old is not None:
            c.execute("delete from note_reactions where id = ?", (old["id"],))
            return {"on": False}
        if c.execute("select count(*) from note_reactions where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()[0] >= MAX_REACTIONS:
            raise HTTPException(422, f"노트 하나에는 반응을 {MAX_REACTIONS:,}개까지 달 수 있습니다.")
        c.execute(
            "insert into note_reactions (id, owner_id, note_guid, comment_id, quote, emoji, author_id, author_email, created) values (?, ?, ?, ?, ?, ?, ?, ?, ?)",
            (str(uuid.uuid4()), owner, guid, cid, quote, emoji, user.id, user.email, now_ms()),
        )
    return {"on": True}
