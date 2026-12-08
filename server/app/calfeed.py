"""캘린더 구독 주소 (외부 캘린더 연결, 계획서 2단계에서 미룬 항목).

구글 캘린더·애플 캘린더·아웃룩에 '주소로 캘린더 추가'를 하면 내 일정·작업 마감·노트 리마인더가 보인다(읽기 전용).
OAuth 없이 되는 방식이라 라즈베리파이 서버에서도 키가 필요 없다. 주소를 아는 사람은 누구나 볼 수 있으므로
주소는 긴 비밀 값이고, 언제든 새 주소로 바꾸거나(이전 주소는 끊김) 끌 수 있다.

GET    /api/calendar/feed          내 구독 설정 {enabled, token, url, tz, tasks, reminders}
PUT    /api/calendar/feed          켜기·설정 바꾸기 {tz, tasks, reminders, reset?}
DELETE /api/calendar/feed          끄기
GET    /api/calendar/{token}.ics   구독 파일 (로그인 없음, text/calendar)

종일 일정·작업은 기기의 0시(로컬)로 저장돼 있으므로, 켤 때 보낸 시간대(tz)로 날짜를 계산한다.
"""
from __future__ import annotations

import json
import re
import secrets
import sqlite3
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import Response
from pydantic import BaseModel

from . import db
from .config import Settings
from .deps import User, conn, current_user, settings
from .security import now_ms

router = APIRouter(prefix="/api/calendar")

FEED_GONE = "캘린더 구독 주소가 꺼졌거나 바뀌었습니다."
PRODID = "-//note//calendar feed//KO"
# 너무 오래된 것은 빼서 파일을 가볍게 (반복 일정은 시작이 오래돼도 넣는다)
KEEP_DAYS = 400


def _zone(tz: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


def _row(c: sqlite3.Connection, user_id: str) -> sqlite3.Row | None:
    return c.execute("select * from cal_feeds where user_id = ?", (user_id,)).fetchone()


def _out(r: sqlite3.Row | None, s: Settings) -> dict:
    """url: 서버의 공개 주소(NOTE_PUBLIC_URL)가 있으면 그 주소로 만든 구독 주소. 없으면 화면이 자기 서버 주소로 만든다"""
    if r is None:
        return {"enabled": False, "token": None, "url": None, "tz": None, "tasks": True, "reminders": True}
    url = f"{s.public_url}/api/calendar/{r['token']}.ics" if s.public_url else None
    return {"enabled": True, "token": r["token"], "url": url, "tz": r["tz"], "tasks": bool(r["tasks"]), "reminders": bool(r["reminders"])}


@router.get("/feed")
def get_feed(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    with db.read(c):
        return _out(_row(c, user.id), s)


class FeedIn(BaseModel):
    tz: str = "UTC"
    tasks: bool = True
    reminders: bool = True
    reset: bool = False


@router.put("/feed")
def put_feed(body: FeedIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    tz = body.tz.strip()[:64] or "UTC"
    if not re.fullmatch(r"[A-Za-z0-9_+\-/]+", tz):
        raise HTTPException(422, "시간대 이름이 올바르지 않습니다.")
    _zone(tz)
    with db.write(c):
        cur = _row(c, user.id)
        token = secrets.token_hex(24) if cur is None or body.reset else cur["token"]
        c.execute(
            "insert into cal_feeds (user_id, token, tz, tasks, reminders, created) values (?, ?, ?, ?, ?, ?)"
            " on conflict (user_id) do update set token = excluded.token, tz = excluded.tz, tasks = excluded.tasks, reminders = excluded.reminders",
            (user.id, token, tz, int(body.tasks), int(body.reminders), now_ms()),
        )
        return _out(_row(c, user.id), s)


@router.delete("/feed")
def delete_feed(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    with db.write(c):
        c.execute("delete from cal_feeds where user_id = ?", (user.id,))
    return _out(None, s)


# ── iCalendar (RFC 5545) ──

def _esc(s: str) -> str:
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n").replace("\r", "")


def _fold(line: str) -> str:
    """한 줄은 75바이트까지. 넘으면 CRLF + 공백으로 잇는다(UTF-8 글자를 자르지 않게)"""
    out, cur, size = [], "", 0
    for ch in line:
        n = len(ch.encode("utf-8"))
        if size + n > (75 if not out else 74):
            out.append(cur)
            cur, size = "", 0
        cur += ch
        size += n
    out.append(cur)
    return "\r\n ".join(out)


def _utc(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y%m%dT%H%M%SZ")


def _date(ms: int, zone: ZoneInfo) -> datetime:
    return datetime.fromtimestamp(ms / 1000, zone)


def _when(prop: str, ms: int, all_day: bool, zone: ZoneInfo) -> str:
    if all_day:
        return f"{prop};VALUE=DATE:{_date(ms, zone).strftime('%Y%m%d')}"
    return f"{prop}:{_utc(ms)}"


def _rrule(r: dict | None) -> str | None:
    if not isinstance(r, dict) or r.get("freq") not in ("daily", "weekly", "monthly", "yearly"):
        return None
    n = r.get("interval") if isinstance(r.get("interval"), int) and r["interval"] > 1 else 1
    return f"RRULE:FREQ={r['freq'].upper()}" + (f";INTERVAL={n}" if n > 1 else "")


def _int(v) -> int | None:
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None


def _vevent(uid: str, stamp: str, summary: str, start: str, end: str, desc: str = "", location: str = "", rrule: str | None = None, url: str | None = None) -> list[str]:
    lines = ["BEGIN:VEVENT", f"UID:{uid}", f"DTSTAMP:{stamp}", start, end, f"SUMMARY:{_esc(summary)}"]
    if desc:
        lines.append(f"DESCRIPTION:{_esc(desc[:2000])}")
    if location:
        lines.append(f"LOCATION:{_esc(location[:500])}")
    if rrule:
        lines.append(rrule)
    if url:
        lines.append(f"URL:{url}")
    lines.append("END:VEVENT")
    return lines


def build(c: sqlite3.Connection, user_id: str, tz: str, tasks: bool, reminders: bool, public_url: str = "", now: int | None = None) -> str:
    zone = _zone(tz)
    now = now if now is not None else now_ms()
    stamp = _utc(now)
    since = now - KEEP_DAYS * 86_400_000
    kinds = ["event"] + (["task"] if tasks else []) + (["note"] if reminders else [])
    marks = ",".join("?" for _ in kinds)
    rows = c.execute(f"select kind, guid, data from sync_entities where user_id = ? and kind in ({marks})", (user_id, *kinds)).fetchall()
    lines = [
        "BEGIN:VCALENDAR", "VERSION:2.0", f"PRODID:{PRODID}", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
        "X-WR-CALNAME:note", f"X-WR-TIMEZONE:{tz}", "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H",
    ]
    note_link = (lambda g: f"{public_url}/?note={g}") if public_url else (lambda g: None)
    for r in rows:
        try:
            d = json.loads(r["data"])
        except ValueError:
            continue
        g = r["guid"]
        if r["kind"] == "event":
            start, end = _int(d.get("start")), _int(d.get("end"))
            if start is None:
                continue
            all_day = bool(d.get("allDay"))
            if end is None or end <= start:
                end = start + (86_400_000 if all_day else 3_600_000)
            rr = _rrule(d.get("repeat"))
            if end < since and not rr:
                continue
            if all_day:
                # 종일 일정의 끝은 '마지막 날 다음 날 0시' — 날짜로 바꿔서 DST에도 하루 단위가 맞게
                first, after = _date(start, zone).date(), _date(end, zone).date()
                if after <= first:
                    after = first + timedelta(days=1)
                end_line = f"DTEND;VALUE=DATE:{after.strftime('%Y%m%d')}"
            else:
                end_line = _when("DTEND", end, False, zone)
            lines += _vevent(f"event-{g}@note", stamp, str(d.get("title") or "제목 없는 일정"), _when("DTSTART", start, all_day, zone), end_line,
                             str(d.get("description") or ""), str(d.get("location") or ""), rr, note_link(d["noteGuid"]) if d.get("noteGuid") else None)
        elif r["kind"] == "task":
            due = _int(d.get("due"))
            if due is None or d.get("completed") or due < since:
                continue
            all_day = bool(d.get("dueAllDay"))
            if all_day:
                end_line = f"DTEND;VALUE=DATE:{(_date(due, zone) + timedelta(days=1)).strftime('%Y%m%d')}"
            else:
                end_line = _when("DTEND", due + 15 * 60_000, False, zone)
            lines += _vevent(f"task-{g}@note", stamp, f"☐ {d.get('title') or '제목 없는 작업'}", _when("DTSTART", due, all_day, zone), end_line,
                             str(d.get("description") or ""), "", _rrule(d.get("repeat")), note_link(d["noteGuid"]) if d.get("noteGuid") else None)
        else:
            a = d.get("attributes") if isinstance(d.get("attributes"), dict) else {}
            at = _int(a.get("reminderTime"))
            if at is None or a.get("reminderDoneTime") or d.get("active") is False or at < since:
                continue
            lines += _vevent(f"reminder-{g}@note", stamp, f"🔔 {d.get('title') or '제목 없음'}", _when("DTSTART", at, False, zone),
                             _when("DTEND", at + 15 * 60_000, False, zone), str(d.get("contentText") or "")[:300], "", None, note_link(g))
    lines.append("END:VCALENDAR")
    return "\r\n".join(_fold(x) for x in lines) + "\r\n"


@router.get("/{token}.ics")
def feed_file(token: str, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if not re.fullmatch(r"[0-9a-f]{16,128}", token):
        raise HTTPException(404, FEED_GONE)
    with db.read(c):
        r = c.execute("select * from cal_feeds where token = ?", (token,)).fetchone()
        if r is None:
            raise HTTPException(404, FEED_GONE)
        body = build(c, r["user_id"], r["tz"], bool(r["tasks"]), bool(r["reminders"]), s.public_url)
    return Response(body, media_type="text/calendar; charset=utf-8", headers={"cache-control": "private, max-age=300", "content-disposition": 'inline; filename="note.ics"'})
