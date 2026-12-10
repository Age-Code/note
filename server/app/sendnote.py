"""노트를 메일로 보내기.

POST /api/notes/{owner}/{guid}/send   {to: [email…], message}

서버에 동기화된 노트 본문(JSON)을 HTML 메일로 바꿔 보낸다. 그림은 본문 안에(cid), 다른 첨부는 메일 첨부로.
노트 주인과 '편집·초대' 권한이 있는 사람만 보낼 수 있다(노트를 남에게 넘길 수 있는 사람).
메일 서버(SMTP)가 설정되지 않았으면 503 — 화면은 /api/health 의 mail 로 메뉴를 막는다.
받는 사람은 한 번에 5명, 한 사람이 한 시간에 20통까지. 첨부는 모두 합쳐 10MB 까지 넣고 나머지는 빼고 알린다.
"""
from __future__ import annotations

import html
import json
import re
import sqlite3
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from . import db, mailer
from .config import Settings
from .deps import RateLimiter, User, conn, current_user, settings
from .files import HASH_RE, blob_path, clean_mime
from .sharing import note_row, require
from .sync import check_guid

router = APIRouter(prefix="/api")

SENDERS = ("owner", "full")
MAX_TO = 5
MAX_ATTACH = 10 * 1024 * 1024
EMAIL_RE = re.compile(r"^[^@\s<>,;\"]+@[^@\s<>,;\"]+\.[^@\s<>,;\"]+$")
send_limit = RateLimiter(20, 60 * 60)
# 서버 전체 하루 한도: 가입이 열려 있어 여러 계정으로 보내도 서버의 메일 계정(Gmail 하루 500통)이 스팸으로 막히지 않게
send_daily = RateLimiter(200, 24 * 60 * 60)

CALLOUT = {"info": ("ℹ️", "#e8f3fb"), "tip": ("💡", "#eaf7ee"), "warn": ("⚠️", "#fdf4e3"), "danger": ("⛔", "#fdeaea")}
SAFE_SCHEMES = ("http", "https", "mailto")


def _e(t: Any) -> str:
    return html.escape(str(t if t is not None else ""), quote=True)


_COLOR_RE = re.compile(r"^(#[0-9a-f]{3,8}|rgba?\(\d{1,3},\d{1,3},\d{1,3}(,(0|1|0?\.\d+))?\))$")


def _safe_color(v: Any) -> str | None:
    """글자색·형광펜 값은 #hex, rgb()만 style에 넣는다 (src/core/color.ts와 같은 규칙)"""
    if not isinstance(v, str):
        return None
    s = re.sub(r"\s+", "", v.strip().lower())
    return s if _COLOR_RE.match(s) else None


_FONT_RE = re.compile(r"^[\w ,\"'-]{1,120}$")
_SIZE_RE = re.compile(r"^(\d{1,3})px$")


def _safe_font(v: Any) -> str | None:
    if not isinstance(v, str):
        return None
    s = " ".join(v.split())
    return s.replace('"', "'") if s and _FONT_RE.match(s) else None


def _safe_size(v: Any) -> str | None:
    if not isinstance(v, str):
        return None
    m = _SIZE_RE.match(v.strip())
    return f"{m.group(1)}px" if m and 4 <= int(m.group(1)) <= 200 else None


def _align(a: dict) -> str:
    al = a.get("textAlign")
    return f"text-align:{al};" if al in ("center", "right", "justify") else ""


def _safe_href(href: Any) -> str | None:
    h = str(href or "").strip()
    return h if urlparse(h).scheme.lower() in SAFE_SCHEMES else None


class Renderer:
    """노트 JSON(ProseMirror) → 메일용 HTML. 모르는 요소는 안의 글만 남긴다."""

    def __init__(self, inline_ok: set[str]):
        self.inline_ok = inline_ok  # 메일에 그림으로 넣은 해시
        self.files: list[dict] = []  # 본문에 나온 첨부 (순서대로, 중복 없이)
        self._seen: set[str] = set()

    def _file(self, attrs: dict) -> str | None:
        h = str(attrs.get("hash") or "").lower()
        if not HASH_RE.match(h):
            return None
        if h not in self._seen:
            self._seen.add(h)
            self.files.append({"hash": h, "mime": attrs.get("mime"), "name": attrs.get("fileName")})
        return h

    def text(self, n: dict) -> str:
        t = _e(n.get("text"))
        for m in n.get("marks") or []:
            k = m.get("type")
            if k == "bold":
                t = f"<strong>{t}</strong>"
            elif k == "italic":
                t = f"<em>{t}</em>"
            elif k == "underline":
                t = f"<u>{t}</u>"
            elif k == "strike":
                t = f"<s>{t}</s>"
            elif k == "code":
                t = f'<code style="background:#f1f1f1;padding:1px 4px;border-radius:3px">{t}</code>'
            elif k == "highlight":
                bg = _safe_color((m.get("attrs") or {}).get("color")) or "#fff3a3"
                t = f'<mark style="background:{bg}">{t}</mark>'
            elif k == "textStyle":
                ma = m.get("attrs") or {}
                col, font, size = _safe_color(ma.get("color")), _safe_font(ma.get("fontFamily")), _safe_size(ma.get("fontSize"))
                css = (f"color:{col};" if col else "") + (f"font-family:{font};" if font else "") + (f"font-size:{size};" if size else "")
                if css:
                    t = f'<span style="{css}">{t}</span>'
            elif k == "superscript":
                t = f"<sup>{t}</sup>"
            elif k == "subscript":
                t = f"<sub>{t}</sub>"
            elif k == "link":
                href = _safe_href((m.get("attrs") or {}).get("href"))
                if href:
                    t = f'<a href="{_e(href)}">{t}</a>'
        return t

    def kids(self, n: dict) -> str:
        return "".join(self.node(c) for c in n.get("content") or [])

    def node(self, n: dict) -> str:
        if not isinstance(n, dict):
            return ""
        k, a = n.get("type"), n.get("attrs") or {}
        if k == "text":
            return self.text(n)
        if k == "hardBreak":
            return "<br>"
        if k == "noteLink":
            return f"<span style=\"color:#2fa4b8\">[[{_e(a.get('title') or '제목 없음')}]]</span>"
        if k == "mention":
            return f"<span style=\"color:#2fa4b8\">@{_e(a.get('label') or a.get('id'))}</span>"
        if k == "inlineMath":
            return f"<code>{_e(a.get('latex'))}</code>"
        if k == "doc":
            return self.kids(n)
        if k == "paragraph":
            return f"<p style=\"margin:0 0 8px;{_align(a)}\">{self.kids(n) or '&nbsp;'}</p>"
        if k == "heading":
            lv = min(max(int(a.get("level") or 1), 1), 6)
            al = _align(a)
            return f"<h{lv} style=\"{al}\">{self.kids(n)}</h{lv}>" if al else f"<h{lv}>{self.kids(n)}</h{lv}>"
        if k == "blockquote":
            return f'<blockquote style="margin:0 0 8px;padding-left:12px;border-left:3px solid #ccc;color:#555">{self.kids(n)}</blockquote>'
        if k == "codeBlock":
            code = "".join(str(c.get("text") or "") for c in n.get("content") or [])
            return f'<pre style="background:#f6f6f6;padding:10px;border-radius:6px;white-space:pre-wrap">{_e(code)}</pre>'
        if k == "mermaid":
            return f'<pre style="background:#f6f6f6;padding:8px;border-radius:6px;white-space:pre-wrap">{_e(a.get("code"))}</pre>'
        if k == "linkCard":
            href = str(a.get("href") or "")
            title = _e(a.get("title") or href)
            desc = f'<div style="color:#666;font-size:13px">{_e(a.get("description"))}</div>' if a.get("description") else ""
            link = f'<a href="{_e(href)}">{title}</a>' if href.startswith(("http://", "https://")) else title
            return f'<div style="border:1px solid #ddd;border-radius:8px;padding:8px 12px;margin:0 0 8px">{link}{desc}</div>'
        if k == "blockMath":
            return f'<pre style="background:#f6f6f6;padding:8px;border-radius:6px">{_e(a.get("latex"))}</pre>'
        if k == "horizontalRule":
            return "<hr>"
        if k == "pageBreak":
            return '<div style="page-break-after:always"></div>'
        if k == "bulletList":
            return f"<ul>{self.kids(n)}</ul>"
        if k == "orderedList":
            return f"<ol>{self.kids(n)}</ol>"
        if k == "listItem":
            return f"<li>{self.kids(n)}</li>"
        if k == "taskList":
            return f'<ul style="list-style:none;padding-left:4px">{self.kids(n)}</ul>'
        if k == "taskItem":
            box = "☑" if a.get("checked") else "☐"
            return f"<li><span>{box}</span> {self.kids(n)}</li>"
        if k == "table":
            return f'<table style="border-collapse:collapse;margin:0 0 8px">{self.kids(n)}</table>'
        if k == "tableRow":
            return f"<tr>{self.kids(n)}</tr>"
        if k in ("tableCell", "tableHeader"):
            tag = "th" if k == "tableHeader" else "td"
            return f'<{tag} style="border:1px solid #ccc;padding:4px 8px;vertical-align:top">{self.kids(n)}</{tag}>'
        if k == "callout":
            icon, bg = CALLOUT.get(str(a.get("kind")), CALLOUT["info"])
            return f'<div style="background:{bg};padding:10px 12px;border-radius:6px;margin:0 0 8px">{icon} {self.kids(n)}</div>'
        if k == "details":
            return f'<div style="border:1px solid #ddd;border-radius:6px;padding:8px 12px;margin:0 0 8px">{self.kids(n)}</div>'
        if k == "detailsSummary":
            return f"<p style=\"margin:0 0 6px\"><strong>▸ {self.kids(n)}</strong></p>"
        if k == "detailsContent":
            return self.kids(n)
        if k == "toc":
            return ""
        if k == "encrypted":
            return '<p style="color:#777">🔒 암호화된 글 — note 앱에서 비밀번호로 열 수 있어요.</p>'
        if k == "image":
            h = self._file(a)
            if h and h in self.inline_ok:
                return f'<p><img src="cid:{h}@note" alt="{_e(a.get("fileName") or a.get("alt") or "")}" style="max-width:100%"></p>'
            src = _safe_href(a.get("src"))
            if src and not h:
                return f'<p><img src="{_e(src)}" alt="" style="max-width:100%"></p>'
            return f"<p>🖼 {_e(a.get('fileName') or '이미지')}</p>"
        if k == "attachment":
            self._file(a)
            return f"<p>📎 {_e(a.get('fileName') or '파일')}</p>"
        return self.kids(n)


def note_files(content: Any) -> list[dict]:
    r = Renderer(set())
    r.node(content if isinstance(content, dict) else {})
    return r.files


def render(title: str, content: Any, inline_ok: set[str]) -> str:
    body = Renderer(inline_ok).node(content if isinstance(content, dict) else {})
    return f'<div style="font-family:-apple-system,Segoe UI,sans-serif;font-size:15px;line-height:1.55;color:#222"><h1 style="font-size:22px">{_e(title)}</h1>{body}</div>'


def plain(n: Any) -> str:
    """텍스트 메일용 (HTML을 못 보는 메일 앱)"""
    if not isinstance(n, dict):
        return ""
    if n.get("type") == "text":
        return str(n.get("text") or "")
    if n.get("type") == "hardBreak":
        return "\n"
    if n.get("type") == "linkCard":
        a = n.get("attrs") or {}
        return f"{a.get('title') or ''} {a.get('href') or ''}".strip() + "\n"
    inner = "".join(plain(c) for c in n.get("content") or [])
    if n.get("type") in ("paragraph", "heading", "codeBlock", "blockMath", "mermaid", "listItem", "taskItem", "tableRow", "detailsSummary"):
        return inner + "\n"
    return inner


class SendIn(BaseModel):
    to: list[str]
    message: str = ""


@router.post("/notes/{owner}/{guid}/send")
def send_note(owner: str, guid: str, body: SendIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid = check_guid(owner), check_guid(guid)
    if not (mailer.configured(s) or s.mail_outbox):
        raise HTTPException(503, "이 서버에는 메일 서버(SMTP)가 설정되지 않아 메일을 보낼 수 없습니다.")
    to = list(dict.fromkeys(t.strip().lower() for t in body.to if t.strip()))
    if not to:
        raise HTTPException(422, "받는 사람 메일 주소를 적어 주세요.")
    if len(to) > MAX_TO:
        raise HTTPException(422, f"한 번에 {MAX_TO}명까지 보낼 수 있습니다.")
    bad = [t for t in to if len(t) > 254 or not EMAIL_RE.match(t)]
    if bad:
        raise HTTPException(422, f"메일 주소가 올바르지 않습니다: {bad[0]}")
    message = body.message.strip()[:2000]
    if user.confirmed_email is None:
        raise HTTPException(403, "메일 주소를 확인한 계정만 노트를 메일로 보낼 수 있습니다.")
    with db.read(c):
        require(c, owner, guid, user, SENDERS)
        row = note_row(c, owner, guid)
        d = json.loads(row["data"])
        mimes = {r["hash"]: r["mime"] for r in c.execute("select hash, mime from files where user_id = ?", (owner,))}
    if d.get("active", True) is False:
        raise HTTPException(409, "휴지통에 있는 노트는 보낼 수 없습니다.")
    title = " ".join(str(d.get("title") or "제목 없음").split()) or "제목 없음"
    content = d.get("content")
    send_limit.check(user.id)
    if send_daily.blocked("all"):
        raise HTTPException(429, "오늘 이 서버에서 보낼 수 있는 메일을 다 썼습니다. 내일 다시 보내 주세요.")
    for _ in to:
        send_daily.hit("all")

    attachments: list[mailer.Attachment] = []
    inline_ok: set[str] = set()
    left_out: list[str] = []
    total = 0
    for f in note_files(content):
        h = f["hash"]
        p = blob_path(s, owner, h)
        name = str(f["name"] or h)[:200]
        if not p.is_file():
            left_out.append(name)
            continue
        size = p.stat().st_size
        if total + size > MAX_ATTACH:
            left_out.append(name)
            continue
        total += size
        mime = clean_mime(mimes.get(h) or f["mime"])
        is_img = mime.startswith("image/") and mime != "image/svg+xml"
        if is_img:
            inline_ok.add(h)
        attachments.append(mailer.Attachment(name, mime, p.read_bytes(), f"{h}@note" if is_img else None))

    intro = f"{user.email} 님이 노트 '{title}'을(를) 보냈습니다."
    note_html = render(title, content, inline_ok)
    msg_html = f'<p style="white-space:pre-wrap;background:#f7f7f7;padding:10px;border-radius:6px">{_e(message)}</p>' if message else ""
    skip_html = f'<p style="color:#a33">크기 제한(10MB)이나 없는 파일 때문에 뺀 첨부: {_e(", ".join(left_out))}</p>' if left_out else ""
    full_html = (
        f'<!doctype html><html><body><p style="color:#666;font-family:sans-serif">{_e(intro)}</p>{msg_html}'
        f'<hr style="border:none;border-top:1px solid #ddd">{note_html}{skip_html}'
        '<p style="color:#999;font-size:12px;font-family:sans-serif">note 앱에서 보낸 메일입니다.</p></body></html>'
    )
    text = intro + (f"\n\n{message}" if message else "") + f"\n\n---\n{title}\n\n{plain(content)}"
    if left_out:
        text += "\n\n뺀 첨부: " + ", ".join(left_out)
    for t in to:
        mailer.send(s, t, f"[note] {title}", text, html=full_html, attachments=attachments, reply_to=user.confirmed_email)
    return {"sent": len(to), "attachments": len(attachments), "leftOut": left_out}
