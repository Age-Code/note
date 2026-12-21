"""일기 공유 링크: 고른 일기 여러 개를 링크 하나로 (동행에게 보여 주기). 로그인 없이 읽기만.

POST   /api/diary/links                    {title, guids[], password?, hideLocation?, expiresDays?} → {token}
GET    /api/diary/links                    내 링크 목록
DELETE /api/diary/links/{token}            링크 끄기
POST   /api/public/diary/{token}           {password?} → {title, entries[], key}   (비밀번호는 주소에 남지 않게 본문으로)
GET    /api/public/diary/{token}/files/{h}?k=   링크에 든 일기의 사진

- 링크를 만든 뒤 일기를 고치면 링크에도 바로 보인다. 휴지통에 넣거나 일기 칸을 떼면 링크에서 빠진다.
- 비밀번호는 scrypt 해시로만 둔다. 틀린 시도는 IP·링크마다 15분에 20번까지.
- 사진 주소의 k는 비밀번호를 맞힌 사람만 받는 값이다 (비밀번호가 없는 링크는 토큰만으로 충분).
- hideLocation이면 좌표를 빼고 보낸다 (장소 이름은 남김).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field

from . import db
from .config import Settings
from .deps import RateLimiter, User, client_ip, conn, current_user, settings
from .files import check_hash, referenced_in, send
from .security import hash_password, now_ms, verify_password
from .sync import check_guid

router = APIRouter(prefix="/api")
wrong_password = RateLimiter(20, 15 * 60)
create_limit = RateLimiter(60, 60 * 60)
GONE = "링크가 없거나 공유가 꺼졌습니다."
MAX_ENTRIES = 1000
MAX_LINKS = 200


class LinkIn(BaseModel):
    title: str = Field("", max_length=120)
    guids: list[str] = Field(..., min_length=1, max_length=MAX_ENTRIES)
    password: str | None = Field(None, max_length=200)
    hideLocation: bool = False
    expiresDays: int | None = Field(None, ge=1, le=3650)


def _diaries(c: sqlite3.Connection, owner: str, guids: list[str]) -> list[dict[str, Any]]:
    """링크에 보일 일기 (지금 살아 있는 것만, 일어난 날짜순)"""
    out = []
    for i in range(0, len(guids), 200):
        part = guids[i : i + 200]
        marks = ",".join("?" * len(part))
        for r in c.execute(f"select data from sync_entities where user_id = ? and kind = 'note' and guid in ({marks})", (owner, *part)):
            d = json.loads(r["data"])
            diary = d.get("diary")
            if d.get("active", True) is False or not isinstance(diary, dict) or not isinstance(diary.get("occurredAt"), (int, float)):
                continue
            out.append(d)
    out.sort(key=lambda d: d["diary"]["occurredAt"])
    return out


@router.post("/diary/links")
def create_link(body: LinkIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    create_limit.check(user.id)
    guids = list(dict.fromkeys(check_guid(g) for g in body.guids))
    found = {d["guid"] for d in _diaries(c, user.id, guids)}
    if not found:
        raise HTTPException(422, "공유할 일기가 없습니다.")
    count = c.execute("select count(*) from diary_links where owner_id = ?", (user.id,)).fetchone()[0]
    if count >= MAX_LINKS:
        raise HTTPException(422, f"공유 링크는 {MAX_LINKS}개까지 만들 수 있습니다. 안 쓰는 링크를 끄세요.")
    token = secrets.token_urlsafe(24)
    pw = body.password.strip() if body.password else ""
    now = now_ms()
    with db.write(c):
        c.execute(
            "insert into diary_links (token, owner_id, title, guids, password_hash, hide_location, created_at, expires_at) values (?, ?, ?, ?, ?, ?, ?, ?)",
            (token, user.id, body.title.strip() or "일기", json.dumps([g for g in guids if g in found]), hash_password(pw) if pw else None,
             1 if body.hideLocation else 0, now, now + body.expiresDays * 86400_000 if body.expiresDays else None),
        )
    return {"token": token, "count": len(found)}


@router.get("/diary/links")
def my_links(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    rows = c.execute("select * from diary_links where owner_id = ? order by created_at desc", (user.id,)).fetchall()
    return {"links": [{
        "token": r["token"], "title": r["title"], "count": len(json.loads(r["guids"])), "password": r["password_hash"] is not None,
        "hideLocation": bool(r["hide_location"]), "created": r["created_at"], "expires": r["expires_at"],
    } for r in rows]}


@router.delete("/diary/links/{token}")
def delete_link(token: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.write(c):
        n = c.execute("delete from diary_links where token = ? and owner_id = ?", (token, user.id)).rowcount
    if not n:
        raise HTTPException(404, GONE)
    return {"ok": True}


def _link(c: sqlite3.Connection, token: str) -> sqlite3.Row:
    if len(token) > 64:
        raise HTTPException(404, GONE)
    r = c.execute("select * from diary_links where token = ?", (token,)).fetchone()
    if r is None or (r["expires_at"] and r["expires_at"] < now_ms()):
        raise HTTPException(404, GONE)
    return r


def _key(link: sqlite3.Row) -> str:
    """사진 주소용 값: 비밀번호를 맞힌 사람만 받는다 (비밀번호 해시와 토큰에서 만든다)"""
    if not link["password_hash"]:
        return ""
    return hashlib.sha256(f"{link['token']}|{link['password_hash']}".encode()).hexdigest()[:32]


class OpenIn(BaseModel):
    password: str | None = Field(None, max_length=200)


def _tag_names(c: sqlite3.Connection, owner: str, guids: set[str]) -> dict[str, str]:
    if not guids:
        return {}
    marks = ",".join("?" * len(guids))
    out = {}
    for r in c.execute(f"select guid, data from sync_entities where user_id = ? and kind = 'tag' and guid in ({marks})", (owner, *guids)):
        name = json.loads(r["data"]).get("name")
        if isinstance(name, str):
            out[r["guid"]] = name
    return out


def view(d: dict[str, Any], hide_location: bool, tags: dict[str, str]) -> dict[str, Any]:
    di = d["diary"]
    keep = {k: di.get(k) for k in ("occurredAt", "placeName", "weather", "people", "mood") if di.get(k) is not None}
    if not hide_location:
        for k in ("lat", "lng"):
            if isinstance(di.get(k), (int, float)):
                keep[k] = di[k]
        photos = di.get("photos")
        if isinstance(photos, dict):
            keep["photos"] = {h: m for h, m in photos.items() if isinstance(m, dict)}
    return {
        "guid": d.get("guid"), "title": d.get("title") or "", "content": d.get("content"),
        "tags": [tags[g] for g in d.get("tagGuids") or [] if g in tags], "diary": keep,
    }


@router.post("/public/diary/{token}")
def open_link(token: str, body: OpenIn, request: Request, c: sqlite3.Connection = Depends(conn)):
    link = _link(c, token)
    if link["password_hash"]:
        key = f"{client_ip(request)}|{token}"
        if wrong_password.blocked(key):
            raise HTTPException(429, "비밀번호를 너무 많이 틀렸습니다. 15분 뒤 다시 시도하세요.")
        if not body.password:
            raise HTTPException(401, "비밀번호가 필요한 링크입니다.")
        if not verify_password(body.password, link["password_hash"]):
            wrong_password.hit(key)
            raise HTTPException(401, "비밀번호가 맞지 않습니다.")
    with db.read(c):
        entries = _diaries(c, link["owner_id"], json.loads(link["guids"]))
        tags = _tag_names(c, link["owner_id"], {g for d in entries for g in d.get("tagGuids") or [] if isinstance(g, str)})
    if not entries:
        raise HTTPException(404, GONE)
    return {"title": link["title"], "key": _key(link), "entries": [view(d, bool(link["hide_location"]), tags) for d in entries]}


@router.get("/public/diary/{token}/files/{h}")
def link_file(token: str, h: str, k: str = "", c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    h = check_hash(h)
    link = _link(c, token)
    want = _key(link)
    if want and not hmac.compare_digest(want, k):
        raise HTTPException(403, "비밀번호를 먼저 넣어 주세요.")
    if not any(h in referenced_in(json.dumps(d, separators=(",", ":"), ensure_ascii=False)) for d in _diaries(c, link["owner_id"], json.loads(link["guids"]))):
        raise HTTPException(404, "이 링크에 없는 파일입니다.")
    return send(s, c, link["owner_id"], h)
