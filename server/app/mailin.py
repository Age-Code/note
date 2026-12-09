"""메일로 노트 넣기: 사람마다 받은 주소(note+코드@도메인)로 메일을 보내면 노트가 된다.

- 서버는 메일함 하나를 주기적으로 읽는다(NOTE_MAILIN_IMAP_* 또는 .eml을 떨어뜨리는 폴더 NOTE_MAILIN_DIR).
  받는 사람 주소의 '+코드'로 계정을 찾는다. 코드는 앱 '환경설정 → 메일로 노트 넣기'에서 보고 새로 만들 수 있다.
- 제목 = 노트 제목. 제목 끝의 '@노트북' 은 그 노트북으로, '#태그' 는 그 태그를 붙인다(있는 것만).
- 본문: 글(text/plain, 없으면 HTML을 글로) + 첨부·그림은 노트 첨부로.
- 한 통 25MB(NOTE_MAX_FILE_MB 기준), 한 번에 50통까지. 처리한 메일은 메일함에서 지운다.
"""
from __future__ import annotations

import email
import hashlib
import imaplib
import json
import logging
import os
import re
import secrets
import sqlite3
import tempfile
import threading
import uuid
from email import policy
from email.message import EmailMessage
from html.parser import HTMLParser
from pathlib import Path
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException

from . import db
from .config import Settings
from .deps import User, conn, current_user, settings
from .files import blob_path, clean_mime
from .mcp import _names, _save, summarize, text_to_nodes
from .security import now_ms

log = logging.getLogger("note.mailin")
router = APIRouter(prefix="/api/mailin")

PER_RUN = 50
CODE_RE = re.compile(r"\+([a-z0-9]{10,32})@", re.I)


def enabled(s: Settings) -> bool:
    return bool(s.mailin_address) and bool(s.mailin_imap_host or s.mailin_dir)


def address_for(s: Settings, code: str) -> str:
    local, _, domain = s.mailin_address.partition("@")
    return f"{local}+{code}@{domain}"


def _code(c: sqlite3.Connection, user_id: str, reset: bool = False) -> str:
    with db.write(c):
        row = c.execute("select code from mailin_codes where user_id = ?", (user_id,)).fetchone()
        if row and not reset:
            return row["code"]
        code = secrets.token_hex(8)
        c.execute(
            "insert into mailin_codes (user_id, code, created_at) values (?, ?, ?)"
            " on conflict (user_id) do update set code = excluded.code, created_at = excluded.created_at",
            (user_id, code, now_ms()),
        )
        return code


@router.get("")
def info(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not enabled(s):
        return {"enabled": False, "address": None}
    return {"enabled": True, "address": address_for(s, _code(c, user.id))}


@router.post("/reset")
def reset(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not enabled(s):
        raise HTTPException(503, "이 서버에는 메일로 노트 넣기가 설정되지 않았습니다.")
    return {"enabled": True, "address": address_for(s, _code(c, user.id, reset=True))}


# ───────────────────────── 메일 → 노트 ─────────────────────────


class _Text(HTMLParser):
    BLOCK = {"p", "div", "br", "li", "tr", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "pre", "hr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out: list[str] = []
        self.skip = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "head", "title"):
            self.skip += 1
        elif tag == "li":
            self.out.append("\n- ")
        elif tag in self.BLOCK:
            self.out.append("\n")

    def handle_endtag(self, tag):
        if tag in ("script", "style", "head", "title"):
            self.skip = max(0, self.skip - 1)
        elif tag in self.BLOCK:
            self.out.append("\n")

    def handle_data(self, data):
        if not self.skip:
            self.out.append(re.sub(r"\s+", " ", data))


def html_to_text(html: str) -> str:
    p = _Text()
    p.feed(html)
    text = "".join(p.out)
    lines = [ln.strip() for ln in text.split("\n")]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines)).strip()


def parse_subject(subject: str) -> tuple[str, str | None, list[str]]:
    """'회의록 @업무 #중요 #회의' → ('회의록', '업무', ['중요', '회의'])"""
    words = subject.split()
    nb, tags = None, []
    while words and len(words[-1]) > 1 and words[-1][0] in "@#":
        w = words.pop()
        if w[0] == "@" and nb is None:
            nb = w[1:]
        elif w[0] == "#":
            tags.insert(0, w[1:])
    return " ".join(words).strip(), nb, tags


def _fits_quota(c: sqlite3.Connection, s: Settings, user_id: str, h: str, size: int) -> bool:
    """업로드(files.py)와 같은 저장 공간 한도. 이미 가진 파일(같은 해시)은 새로 차지하지 않는다."""
    if not s.user_quota_mb:
        return True
    if c.execute("select 1 from files where user_id = ? and hash = ?", (user_id, h)).fetchone():
        return True
    used = c.execute("select coalesce(sum(size), 0) from files where user_id = ?", (user_id,)).fetchone()[0]
    return used + size <= s.user_quota_mb * 1024 * 1024


def _store_blob(c: sqlite3.Connection, s: Settings, user_id: str, data: bytes, mime: str) -> str:
    h = hashlib.md5(data).hexdigest()
    dest = blob_path(s, user_id, h)
    dest.parent.mkdir(parents=True, exist_ok=True)
    if not dest.exists():
        fd, tmp = tempfile.mkstemp(dir=dest.parent, prefix=".mail-")
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, dest)
    with db.write(c):
        c.execute(
            "insert into files (user_id, hash, size, mime, created_at) values (?, ?, ?, ?, ?) on conflict (user_id, hash) do nothing",
            (user_id, h, len(data), mime, now_ms()),
        )
    return h


def user_for(c: sqlite3.Connection, msg: EmailMessage) -> str | None:
    heads = []
    for k in ("Delivered-To", "X-Original-To", "To", "Cc", "Envelope-To"):
        heads += [str(v) for v in msg.get_all(k, [])]
    for m in CODE_RE.finditer(" ".join(heads)):
        row = c.execute("select user_id from mailin_codes where code = ?", (m.group(1).lower(),)).fetchone()
        if row:
            return row["user_id"]
    return None


def to_note(c: sqlite3.Connection, s: Settings, raw: bytes) -> dict | None:
    """메일 한 통을 노트로. 받을 사람을 못 찾으면 None"""
    if len(raw) > s.max_file_mb * 1024 * 1024 + 1_000_000:
        log.warning("메일로 노트 넣기: 너무 큰 메일 버림 (%d bytes)", len(raw))
        return None
    msg = email.message_from_bytes(raw, policy=policy.default)
    assert isinstance(msg, EmailMessage)
    user_id = user_for(c, msg)
    if user_id is None:
        return None
    title, want_nb, want_tags = parse_subject(str(msg.get("Subject") or ""))

    text_part = msg.get_body(preferencelist=("plain",))
    html_part = msg.get_body(preferencelist=("html",))
    body = ""
    try:
        if text_part is not None:
            body = text_part.get_content()
        elif html_part is not None:
            body = html_to_text(html_part.get_content())
    except (LookupError, ValueError):
        body = ""
    body = body.replace("\r\n", "\n").strip()[:200_000]

    nodes = text_to_nodes(body) if body else [{"type": "paragraph"}]
    resources = []
    skipped: list[str] = []
    for part in msg.iter_attachments():
        try:
            data = part.get_content()
        except (LookupError, ValueError):
            continue
        if isinstance(data, str):
            data = data.encode()
        if not isinstance(data, bytes) or not data:
            continue
        mime = clean_mime(part.get_content_type())
        name = (part.get_filename() or "").strip()[:200] or ("그림" if mime.startswith("image/") else "첨부 파일")
        if len(data) > s.max_file_mb * 1024 * 1024:
            skipped.append(f"{name} (파일 하나는 {s.max_file_mb} MB까지)")
            continue
        if not _fits_quota(c, s, user_id, hashlib.md5(data).hexdigest(), len(data)):
            skipped.append(f"{name} (저장 공간 {s.user_quota_mb} MB를 다 씀)")
            continue
        h = _store_blob(c, s, user_id, data, mime)
        if any(r["hash"] == h for r in resources):
            continue
        kind = "image" if mime in ("image/png", "image/jpeg", "image/gif", "image/webp") else "attachment"
        nodes.append({"type": kind, "attrs": {"hash": h, "mime": mime, "size": len(data), "fileName": name}})
        resources.append({"hash": h, "mime": mime, "size": len(data), "fileName": name})
    for name in skipped:
        nodes.append({"type": "paragraph", "content": [{"type": "text", "text": f"빠진 첨부: {name}"}]})

    with db.write(c):
        nbs, tags = _names(c, user_id)
        if not nbs:
            nb = str(uuid.uuid4())
            nbdata = {"guid": nb, "name": "내 노트북", "stack": None, "isDefault": True, "created": now_ms(), "updated": now_ms()}
            from .sync import bump_usn

            c.execute(
                "insert into sync_entities (user_id, kind, guid, usn, data) values (?, 'notebook', ?, ?, ?)",
                (user_id, nb, bump_usn(c, user_id), json.dumps(nbdata, ensure_ascii=False)),
            )
            nbs = {nb: nbdata}
        target = None
        if want_nb:
            target = next((g for g, x in nbs.items() if str(x.get("name") or "").lower() == want_nb.lower()), None)
        target = target or next((g for g, x in nbs.items() if x.get("isDefault")), None) or next(iter(nbs))
        by_name = {v.lower(): k for k, v in tags.items()}
        tag_guids = [by_name[t.lower()] for t in want_tags if t.lower() in by_name]
        doc = {"type": "doc", "content": nodes}
        t = now_ms()
        sender = str(msg.get("From") or "")[:200]
        note = {
            "guid": str(uuid.uuid4()), "notebookGuid": target, "title": title[:255] or "메일", "content": doc, **summarize(doc),
            "created": t, "updated": t, "deleted": None, "active": True, "tagGuids": tag_guids,
            "attributes": {"source": "mail.smtp", "author": sender}, "resources": resources,
        }
        _save(c, s, user_id, note, None)
    return {"user": user_id, "guid": note["guid"], "title": note["title"]}


# ───────────────────────── 메일함 읽기 ─────────────────────────


MAX_TRIES = 3
_failures: dict[str, int] = {}
_given_up: set[str] = set()  # 계속 실패해 메일함에 남겨 둔 메일 (서버를 다시 띄우면 다시 시도)


def handle_mail(c: sqlite3.Connection, s: Settings, raw: bytes | None) -> str:
    """메일 하나를 처리한다. 'note'(노트 생김) · 'done'(받을 사람이 없는 등 버려도 되는 메일) ·
    'retry'(예외 — 지우지 말고 다음에 다시) · 'failed'(MAX_TRIES번 실패, 지우지 말고 옆에 남김) ·
    'skip'(이미 포기한 메일)."""
    if not raw:
        return "done"
    key = hashlib.sha256(raw).hexdigest()
    if key in _given_up:
        return "skip"
    try:
        made = to_note(c, s, raw)
    except Exception:  # noqa: BLE001
        _failures[key] = _failures.get(key, 0) + 1
        log.exception("메일로 노트 넣기: 메일 처리 실패 (%d/%d)", _failures[key], MAX_TRIES)
        if _failures[key] >= MAX_TRIES:
            _failures.pop(key, None)
            return "failed"
        return "retry"
    _failures.pop(key, None)
    return "note" if made else "done"


def poll_dir(c: sqlite3.Connection, s: Settings) -> int:
    n = 0
    d = Path(s.mailin_dir)
    for f in sorted(d.glob("*.eml"))[:PER_RUN]:
        r = handle_mail(c, s, f.read_bytes())
        n += r == "note"
        if r in ("note", "done"):
            f.unlink(missing_ok=True)
        elif r == "failed":
            f.rename(f.with_suffix(".failed"))  # 계속 실패하면 지우지 않고 옆에 남겨 둔다
    return n


_ADDR_HEADERS = "(BODY.PEEK[HEADER.FIELDS (TO CC DELIVERED-TO X-ORIGINAL-TO ENVELOPE-TO)])"


_MONTHS = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _imap_since(days: int = 7) -> str:
    """IMAP SEARCH SINCE 날짜 (로캘과 상관없이 영어 달 이름)"""
    import datetime as _dt

    d = _dt.date.today() - _dt.timedelta(days=days)
    return f"{d.day:02d}-{_MONTHS[d.month - 1]}-{d.year}"


def poll_imap(c: sqlite3.Connection, s: Settings) -> int:
    """메일함에서 받는 주소(+코드)에 맞는 메일만 노트로 만들고 지운다.
    - 읽음 여부는 보지 않는다(사람이 메일함에서 먼저 열어 봐도 들어오게).
    - 코드가 맞지 않는 메일은 건드리지 않는다(개인 메일함을 잘못 넣어도 메일을 잃지 않게)."""
    n = 0
    m = imaplib.IMAP4_SSL(s.mailin_imap_host, s.mailin_imap_port, timeout=60)
    try:
        m.login(s.mailin_imap_user, s.mailin_imap_password)
        m.select("INBOX")
        typ, data = m.search(None, "UNDELETED", "SINCE", _imap_since())
        ids = (data[0] or b"").split()[-PER_RUN * 4:] if typ == "OK" else []
        mine = []
        for i in ids:
            typ, parts = m.fetch(i, _ADDR_HEADERS)
            head = next((p[1] for p in parts or [] if isinstance(p, tuple)), None)
            if head and user_for(c, email.message_from_bytes(head, policy=policy.default)) is not None:  # type: ignore[arg-type]
                mine.append(i)
        for i in mine[:PER_RUN]:
            typ, parts = m.fetch(i, "(BODY.PEEK[])")
            raw = next((p[1] for p in parts or [] if isinstance(p, tuple)), None)
            r = handle_mail(c, s, raw)
            n += r == "note"
            if r in ("note", "done"):
                m.store(i, "+FLAGS", "\\Deleted")
            elif r == "failed":
                log.error("메일로 노트 넣기: 메일 %s를 %d번 처리하지 못해 메일함에 남겨 둠", i.decode(), MAX_TRIES)
                _given_up.add(hashlib.sha256(raw or b"").hexdigest())
            # 'retry'는 그대로 두면 다음 번에 다시 읽는다
        m.expunge()
    finally:
        try:
            m.logout()
        except Exception:  # noqa: BLE001
            pass
    return n


def poll(c: sqlite3.Connection, s: Settings) -> int:
    if s.mailin_dir:
        return poll_dir(c, s)
    if s.mailin_imap_host:
        return poll_imap(c, s)
    return 0


def start_background(s: Settings) -> Callable[[], None]:
    stop = threading.Event()
    if not enabled(s) or s.mailin_minutes <= 0:
        return stop.set

    def loop():
        while not stop.wait(s.mailin_minutes * 60):
            try:
                c = db.connect(s.database)
                try:
                    got = poll(c, s)
                    if got:
                        log.info("메일로 노트 넣기: %d통", got)
                finally:
                    c.close()
            except Exception:  # noqa: BLE001
                log.exception("메일로 노트 넣기: 메일함 읽기 실패")

    threading.Thread(target=loop, name="mailin", daemon=True).start()
    return stop.set
