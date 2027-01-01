"""첨부 파일(이미지·파일) 저장 — 구현 명세 ① Resource.

파일 내용은 MD5(16진 32자)로 이름을 붙여 서버 디스크에 둔다: <files_dir>/<user_id>/<hash 앞 2자>/<hash>
노트 본문(JSON)에는 그 해시만 들어 있어서, 같은 파일은 한 번만 저장되고 노트 동기화와 따로 오간다.

POST /api/files/missing                    {hashes} 중 서버에 없는 것 (올리기 전에 확인)
PUT  /api/files/{hash}                     올리기 (본문 = 파일 내용, content-type = 형식). MD5가 맞아야 받는다
GET  /api/files/{hash}                     내려받기 (내 파일)
GET|PUT /api/notes/{owner}/{guid}/files/{hash}   공유받은 노트의 첨부 (그 노트에 든 것만 / 편집 권한이 있어야 올림)
GET|PUT /api/public/{token}/files/{hash}         링크로 연 노트의 첨부

받은 파일은 화면에서 fetch로만 읽지만, 혹시 주소로 바로 열려도 스크립트가 돌지 않게 sandbox CSP와 nosniff를 붙인다.
"""
from __future__ import annotations

import hashlib
import logging
import os
import re
import shutil
import sqlite3
import tempfile
import threading
from pathlib import Path
from typing import Iterable

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel

from . import db, history
from .config import Settings
from .deps import User, conn, current_user, lenient_user, settings
from .security import now_ms
from .sharing import LINK_GONE, limit_public_write, note_row, require
from .sync import check_guid

log = logging.getLogger("note.files")
router = APIRouter(prefix="/api")

HASH_RE = re.compile(r"^[0-9a-f]{32}$")
MIME_RE = re.compile(r"^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$")
# 본문 JSON 안의 첨부 해시 ("hash":"…")
REF_RE = re.compile(r'"hash":"([0-9a-f]{32})"')
# 올린 지 이만큼 안 된 파일은 어느 노트에도 없어도 지우지 않는다 (파일을 먼저 올리고 노트를 나중에 올리므로)
GC_GRACE_MS = 3_600_000
CHUNK = 1 << 16


def check_hash(h: str) -> str:
    h = h.lower()
    if not HASH_RE.match(h):
        raise HTTPException(422, "파일 해시 형식이 올바르지 않습니다.")
    return h


def files_root(s: Settings) -> Path:
    return s.files_dir if s.files_dir is not None else s.database.parent / "files"


def blob_path(s: Settings, user_id: str, h: str) -> Path:
    return files_root(s) / user_id / h[:2] / h


# 같은 출처에서 스크립트·스타일로 읽힐 수 있는 형식. 화면 CSP(script-src 'self')는 이 서버의 파일을 믿으므로
# 사용자가 올린 파일이 이 형식으로 나가면 <script src="/api/…/files/…">·서비스 워커 등록의 재료가 될 수 있다.
# 내려줄 때는 이진 파일로만 보낸다 (화면은 노트에 적힌 형식을 따로 쓰므로 보이는 데는 차이가 없다).
SCRIPTISH_RE = re.compile(r"(java|ecma|j|live|vb)script|x-javascript|^text/css$|wasm|xslt?\b|^text/xsl")


def served_mime(m: str) -> str:
    return "application/octet-stream" if SCRIPTISH_RE.search(m or "") else (m or "application/octet-stream")


def clean_mime(m: str | None) -> str:
    m = (m or "").split(";")[0].strip().lower()
    return m if MIME_RE.match(m) else "application/octet-stream"


async def store(request: Request, s: Settings, c: sqlite3.Connection, user_id: str, h: str, actor_id: str | None = None) -> dict:
    """user_id의 저장소에 올린다. actor_id는 실제로 올린 사람(공유 노트 편집자·링크 방문자면 주인과 다름, 링크는 None)"""
    """요청 본문을 받아 MD5를 확인하고 저장한다. 이미 있으면 받기만 하고 버린다."""
    h = check_hash(h)
    gc_keep(s, user_id, [h])
    limit = s.max_file_mb * 1024 * 1024
    declared = request.headers.get("content-length")
    if declared and declared.isdigit() and int(declared) > limit:
        raise HTTPException(413, f"파일 하나는 {s.max_file_mb} MB까지 올릴 수 있습니다.")
    dest = blob_path(s, user_id, h)
    dest.parent.mkdir(parents=True, exist_ok=True)
    md5 = hashlib.md5()
    size = 0
    fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=".up-")
    try:
        with os.fdopen(fd, "wb") as f:
            async for chunk in request.stream():
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"파일 하나는 {s.max_file_mb} MB까지 올릴 수 있습니다.")
                md5.update(chunk)
                f.write(chunk)
        if md5.hexdigest() != h:
            raise HTTPException(422, "파일 내용이 해시와 맞지 않습니다. 다시 올려 주세요.")
        mime = clean_mime(request.headers.get("content-type"))

        def save() -> None:
            # DB(쓰기 잠금을 기다릴 수 있음)·파일 옮기기는 이벤트 루프 밖에서
            if s.user_quota_mb:
                used = c.execute("select coalesce(sum(size), 0) from files where user_id = ? and hash <> ?", (user_id, h)).fetchone()[0]
                if used + size > s.user_quota_mb * 1024 * 1024:
                    raise HTTPException(507, f"저장 공간({s.user_quota_mb} MB)을 다 썼습니다. 필요 없는 첨부가 든 노트를 영구 삭제하세요.")
            os.replace(tmp, dest)
            with db.write(c):
                c.execute(
                    "insert into files (user_id, hash, size, mime, created_at) values (?, ?, ?, ?, ?) on conflict (user_id, hash) do nothing",
                    (user_id, h, size, mime, now_ms()),
                )

        await run_in_threadpool(save)
        tmp = ""
    finally:
        if tmp:
            Path(tmp).unlink(missing_ok=True)
    from . import ai  # 서로 부르는 모듈이라 여기서 가져온다

    ai.after_upload(s, user_id, h, mime, actor_id)
    return {"ok": True, "hash": h, "size": size}


def send(s: Settings, c: sqlite3.Connection, user_id: str, h: str) -> FileResponse:
    h = check_hash(h)
    row = c.execute("select mime from files where user_id = ? and hash = ?", (user_id, h)).fetchone()
    p = blob_path(s, user_id, h)
    if row is None or not p.is_file():
        raise HTTPException(404, "파일이 서버에 없습니다.")
    return FileResponse(
        p,
        media_type=served_mime(row["mime"]),
        headers={
            "cache-control": "private, max-age=31536000, immutable",
            "x-content-type-options": "nosniff",
            "content-security-policy": "sandbox; default-src 'none'",
            "content-disposition": "attachment",
        },
    )


def referenced_in(data: str) -> set[str]:
    return set(REF_RE.findall(data))


def gc_user(c: sqlite3.Connection, s: Settings, user_id: str, only: set[str] | None = None, grace_ms: int = GC_GRACE_MS) -> int:
    """어느 노트(휴지통 포함)·템플릿에도 없는 파일을 지운다. only가 있으면 그 해시만 살핀다. 지운 개수를 돌려준다."""
    with db.write(c):
        if only is not None and not only:
            return 0
        refs: set[str] = set()
        for (data,) in c.execute("select data from sync_entities where user_id = ? and kind in ('note', 'template')", (user_id,)):
            refs |= referenced_in(data)
        for data in history.version_refs(c, user_id):  # 이전 버전에 든 첨부도 남긴다
            refs |= referenced_in(data)
        cutoff = now_ms() - grace_ms
        rows = c.execute("select hash from files where user_id = ? and created_at < ?", (user_id, cutoff)).fetchall()
        gone = [r["hash"] for r in rows if r["hash"] not in refs and (only is None or r["hash"] in only)]
        for h in gone:
            c.execute("delete from files where user_id = ? and hash = ?", (user_id, h))
            c.execute("delete from ai_texts where user_id = ? and hash = ?", (user_id, h))
    for h in gone:
        blob_path(s, user_id, h).unlink(missing_ok=True)
    return len(gone)


# 노트를 지울 때마다 정리하면 그때마다 남은 노트를 모두 읽는다(쓰기 잠금을 잡은 채로). 휴지통에 노트가 수백 개면
# 비우는 데 몇십 분이 걸려서, 지우기가 잠잠해진 뒤 모아서 한 번만 한다.
GC_DELAY = 5.0
_gc_lock = threading.Lock()
_gc_pending: dict[tuple[Path, str], tuple[Settings, set[str]]] = {}
_gc_timer: threading.Timer | None = None


def gc_soon(s: Settings, user_id: str, hashes: set[str]) -> None:
    """영구 삭제한 노트에 들었던 첨부를 곧 정리한다"""
    global _gc_timer
    if not hashes:
        return
    with _gc_lock:
        _gc_pending.setdefault((s.database, user_id), (s, set()))[1].update(hashes)
        if _gc_timer:
            _gc_timer.cancel()
        _gc_timer = threading.Timer(GC_DELAY, gc_flush)
        _gc_timer.daemon = True
        _gc_timer.start()


def gc_keep(s: Settings, user_id: str, hashes: Iterable[str]) -> None:
    """곧 노트에 다시 들어갈 첨부(기기가 서버에 있는지 물었거나 다시 올림)는 기다리던 정리에서 뺀다"""
    with _gc_lock:
        p = _gc_pending.get((s.database, user_id))
        if p:
            p[1].difference_update(hashes)


def gc_flush() -> None:
    """모아 둔 정리를 지금 한다 (서버를 끌 때도). 실패해도 파일이 남을 뿐이고, 관리 명령 gc로 지울 수 있다"""
    global _gc_timer
    with _gc_lock:
        if _gc_timer:
            _gc_timer.cancel()
        _gc_timer = None
        todo = dict(_gc_pending)
        _gc_pending.clear()
    for (path, user_id), (s, hashes) in todo.items():
        try:
            c = db.connect(path)
            try:
                gc_user(c, s, user_id, only=hashes)
            finally:
                c.close()
        except Exception:  # noqa: BLE001 — 뒤에서 도는 일이라 다른 계정까지 멈추지 않게
            log.exception("첨부 정리 실패")


def remove_user_files(s: Settings, user_id: str) -> None:
    shutil.rmtree(files_root(s) / user_id, ignore_errors=True)


# ───── 내 파일 ─────


class MissingIn(BaseModel):
    hashes: list[str]


@router.post("/files/missing")
def missing(body: MissingIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if len(body.hashes) > 1000:
        raise HTTPException(422, "한 번에 1,000개까지 물어볼 수 있습니다.")
    hs = sorted({check_hash(h) for h in body.hashes})
    gc_keep(s, user.id, hs)
    have = {r[0] for r in c.execute(f"select hash from files where user_id = ? and hash in ({','.join('?' * len(hs))})", (user.id, *hs))} if hs else set()
    return {"missing": [h for h in hs if h not in have or not blob_path(s, user.id, h).is_file()]}


@router.put("/files/{h}")
async def upload(h: str, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    return await store(request, s, c, user.id, h, user.id)


@router.get("/files/{h}")
def download(h: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    return send(s, c, user.id, h)


# ───── 공유받은 노트 ─────


UPLOAD_KEEP_MS = 30 * 24 * 3600_000


def remember_upload(c: sqlite3.Connection, owner: str, actor: str, h: str) -> None:
    """편집자(actor)가 주인 저장소에 h를 내용째 올렸다 — 이 사람은 이 파일을 본문에 넣어도 된다"""
    t = now_ms()
    with db.write(c):
        c.execute(
            "insert into shared_uploads (owner_id, actor, hash, created_at) values (?, ?, ?, ?)"
            " on conflict (owner_id, actor, hash) do update set created_at = excluded.created_at",
            (owner, actor, h, t),
        )
        c.execute("delete from shared_uploads where owner_id = ? and created_at < ?", (owner, t - UPLOAD_KEEP_MS))


def check_new_refs(c: sqlite3.Connection, owner: str, actor: str, old: str, new: str) -> None:
    """주인이 아닌 사람이 본문을 고칠 때(쓰기 트랜잭션 안): 새로 넣은 첨부는 그 사람이 직접 올렸거나
    공유받은 노트를 열 때 이미 볼 수 있었던 것(sharing.grant_seen)만.
    주인의 다른 노트에 있는 파일의 MD5만 알면 본문에 넣고 공유 경로로 받아 가던 것을 막는다."""
    added = referenced_in(new) - referenced_in(old)
    if not added:
        return
    q = ",".join("?" * len(added))
    have = {r[0] for r in c.execute(
        f"select hash from shared_uploads where owner_id = ? and actor = ? and hash in ({q})", (owner, actor, *added)
    )}
    if added - have:
        raise HTTPException(403, "새 첨부를 먼저 올린 뒤 저장해 주세요. (받은 적 없는 파일은 본문에 넣을 수 없습니다)")


def shared_note_has(c: sqlite3.Connection, owner: str, guid: str, h: str) -> None:
    row = note_row(c, owner, guid)
    if row is None or h not in referenced_in(row["data"]):
        raise HTTPException(404, "이 노트에 없는 파일입니다.")


@router.get("/notes/{owner}/{guid}/files/{h}")
def shared_download(owner: str, guid: str, h: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid, h = check_guid(owner), check_guid(guid), check_hash(h)
    require(c, owner, guid, user, ("owner", "full", "modify", "read"))
    shared_note_has(c, owner, guid, h)
    return send(s, c, owner, h)


@router.put("/notes/{owner}/{guid}/files/{h}")
async def shared_upload(owner: str, guid: str, h: str, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid = check_guid(owner), check_guid(guid)
    role = require(c, owner, guid, user, ("owner", "full", "modify"))
    # 노트 주인의 저장 공간에 둔다. 본문에 넣지 않으면 한 시간 뒤 정리 대상이 된다.
    r = await store(request, s, c, owner, h, user.id)
    if role != "owner":
        await run_in_threadpool(remember_upload, c, owner, f"u:{user.id}", r["hash"])
    return r


# ───── 링크 방문자 ─────


def link_of(c: sqlite3.Connection, token: str) -> sqlite3.Row:
    link = c.execute("select owner_id, note_guid, permission from note_links where token = ?", (token,)).fetchone()
    row = link and c.execute(
        "select json_type(data, '$.active') is not 'false' from sync_entities where user_id = ? and kind = 'note' and guid = ?",
        (link["owner_id"], link["note_guid"]),
    ).fetchone()
    if not row or not row[0]:
        raise HTTPException(404, LINK_GONE)
    return link


@router.get("/public/{token}/files/{h}")
def public_download(token: str, h: str, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    h = check_hash(h)
    link = link_of(c, token)
    shared_note_has(c, link["owner_id"], link["note_guid"], h)
    return send(s, c, link["owner_id"], h)


@router.put("/public/{token}/files/{h}")
async def public_upload(token: str, h: str, request: Request, _: User | None = Depends(lenient_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    link = link_of(c, token)
    if link["permission"] != "edit":
        raise HTTPException(403, "보기만 할 수 있는 링크입니다.")
    limit_public_write(request, s)
    r = await store(request, s, c, link["owner_id"], h)
    await run_in_threadpool(remember_upload, c, link["owner_id"], f"link:{token}", r["hash"])
    return r
