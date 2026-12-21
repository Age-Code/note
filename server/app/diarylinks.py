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
- 사진은 늘 위치·숨은 정보(EXIF GPS·XMP·IPTC)를 지워 보낸다(imgmeta). 지울 수 없는 형식(HEIC 등)·사진 아닌 첨부는 보내지 않는다.
- 로그인 없이 부르므로 IP마다 횟수를 제한하고, 링크가 쓰는 파일 목록은 주인의 변경 번호(update_count)와 함께 기억해
  사진마다 일기를 다시 풀지 않는다 (Pi 3B+).
"""
from __future__ import annotations

import hashlib
import hmac
import json
import secrets
import sqlite3
import threading
from collections import OrderedDict
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from . import db
from .config import Settings
from .deps import RateLimiter, User, client_ip, conn, current_user, settings
from . import imgmeta
from .files import blob_path, check_hash, referenced_in
from .security import hash_password, now_ms, verify_password
from .sync import check_guid

router = APIRouter(prefix="/api")
wrong_password = RateLimiter(20, 15 * 60)
create_limit = RateLimiter(60, 60 * 60)
# 로그인 없이 부르는 것: IP마다 (열기는 10분에 60번, 사진은 10분에 1500번 — 사진 수백 장짜리 여행기도 한 번에 열리게)
open_limit = RateLimiter(60, 10 * 60)
file_limit = RateLimiter(1500, 10 * 60)
MAX_FILE = 40 * 1024 * 1024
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


def _update_count(c: sqlite3.Connection, owner: str) -> int:
    r = c.execute("select update_count from sync_accounts where user_id = ?", (owner,)).fetchone()
    return int(r[0]) if r else 0


class _RefCache:
    """링크 토큰 → (주인 변경 번호, 링크 일기들이 쓰는 파일 해시). 주인이 무엇이든 고치면 번호가 바뀌어 다시 센다."""

    def __init__(self, size: int = 256):
        self.size = size
        self.items: OrderedDict[str, tuple[int, int, frozenset[str]]] = OrderedDict()
        self.lock = threading.Lock()

    def get(self, c: sqlite3.Connection, link: sqlite3.Row) -> frozenset[str]:
        token, owner = link["token"], link["owner_id"]
        with db.read(c):
            ver = _update_count(c, owner)
            key_guids = hash(link["guids"])
            with self.lock:
                hit = self.items.get(token)
                if hit and hit[0] == ver and hit[1] == key_guids:
                    self.items.move_to_end(token)
                    return hit[2]
            refs: set[str] = set()
            for d in _diaries(c, owner, json.loads(link["guids"])):
                refs |= referenced_in(json.dumps(d, separators=(",", ":"), ensure_ascii=False))
        out = frozenset(refs)
        with self.lock:
            self.items[token] = (ver, key_guids, out)
            self.items.move_to_end(token)
            while len(self.items) > self.size:
                self.items.popitem(last=False)
        return out

    def clear(self) -> None:
        with self.lock:
            self.items.clear()


link_refs = _RefCache()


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
            # 본문에 남은 사진의 촬영 정보만 (지운 사진의 시각·좌표는 보내지 않는다)
            live = referenced_in(json.dumps(d.get("content"), separators=(",", ":"), ensure_ascii=False))
            keep["photos"] = {h: m for h, m in photos.items() if isinstance(m, dict) and h in live}
    return {
        "guid": d.get("guid"), "title": d.get("title") or "", "content": d.get("content"),
        "tags": [tags[g] for g in d.get("tagGuids") or [] if g in tags], "diary": keep,
    }


@router.post("/public/diary/{token}")
def open_link(token: str, body: OpenIn, request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if s.rate_limit:
        open_limit.check(f"ip:{client_ip(request)}")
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
def link_file(token: str, h: str, request: Request, k: str = "", c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if s.rate_limit:
        file_limit.check(f"ip:{client_ip(request)}")
    h = check_hash(h)
    link = _link(c, token)
    want = _key(link)
    if want and not hmac.compare_digest(want, k):
        raise HTTPException(403, "비밀번호를 먼저 넣어 주세요.")
    if h not in link_refs.get(c, link):
        raise HTTPException(404, "이 링크에 없는 파일입니다.")
    owner = link["owner_id"]
    row = c.execute("select mime from files where user_id = ? and hash = ?", (owner, h)).fetchone()
    p = blob_path(s, owner, h)
    if row is None or not p.is_file():
        raise HTTPException(404, "파일이 서버에 없습니다.")
    if p.stat().st_size > MAX_FILE:
        raise HTTPException(404, "링크로 보낼 수 없는 큰 파일입니다.")
    # 위치(EXIF GPS 등)를 지운 사본만 보낸다. 지울 수 없는 형식은 보내지 않는다.
    clean = imgmeta.strip(p.read_bytes())
    if clean is None:
        raise HTTPException(415, "이 파일은 위치 정보를 지울 수 없어 링크로 보내지 않습니다.")
    data, mime = clean
    return Response(data, media_type=mime, headers={
        "cache-control": "private, max-age=86400",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
        "content-disposition": "attachment",
    })
