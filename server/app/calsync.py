"""구글 캘린더·아웃룩 캘린더 양방향 동기화.

계정을 연결하면 서버가 주기적으로(기본 15분, NOTE_CALSYNC_MINUTES) 그 계정의 기본 캘린더와 note 일정을 맞춘다.
- 가져오기: 바깥 캘린더의 새 일정·고친 일정·지운 일정을 내 note 일정(sync_entities kind='event')에 반영
- 보내기: note에서 만든·고친·지운 일정을 바깥 캘린더에 반영
  (note에서 만든 일정은 '새 일정 보내기'가 켜진 계정 하나에만 보낸다. 가져온 일정은 그 계정에만 되돌려 보낸다)
- 둘 다 고쳤으면 나중에 고친 쪽을 남긴다.

설정(서버 .env)
- 구글: GOOGLE_CLIENT_ID/SECRET (Google 로그인과 같은 클라이언트). Google Cloud에서 Calendar API를 켜고
  승인된 리디렉션 URI에 <NOTE_PUBLIC_URL>/api/calsync/callback 추가.
- 아웃룩: MS_CLIENT_ID/SECRET (Microsoft Entra 앱 등록, 위임 권한 Calendars.ReadWrite·offline_access·User.Read),
  리디렉션 URI 같은 주소. 개인·회사 계정 모두: MS_TENANT=common(기본).

연결 흐름: 화면이 POST /api/calsync/start {provider, tz} → 받은 주소로 이동 → 제공자 로그인·허용 →
/api/calsync/callback 에서 'note 계정 ○○에 이 캘린더를 연결할까요?' 확인 → POST /api/calsync/approve.
(남이 만든 연결 주소를 눌러 내 캘린더가 남의 note 계정에 붙는 일을 막으려고 확인을 한 번 더 받는다)

GET    /api/calsync                 연결한 계정 목록·켜진 제공자
POST   /api/calsync/start           {provider, tz} → {url}
GET    /api/calsync/callback        (제공자가 돌려보냄) 확인 화면
POST   /api/calsync/approve         (확인 화면의 폼)
POST   /api/calsync/{id}/sync       지금 맞추기
PATCH  /api/calsync/{id}            {pushNew?} 새 일정 보낼 계정
DELETE /api/calsync/{id}?keep=1     연결 끊기 (keep=0이면 가져온 일정도 note에서 지움)
"""
from __future__ import annotations

import base64
import hashlib
import html
import json
import logging
import re
import secrets
import sqlite3
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from datetime import date, datetime, timezone
from typing import Any, Callable
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi.concurrency import run_in_threadpool
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse
from pydantic import BaseModel

from . import db
from .config import Settings
from .deps import RateLimiter, User, conn, current_user, settings
from .security import now_ms
from .sync import bump_usn

log = logging.getLogger("note.calsync")
router = APIRouter(prefix="/api/calsync")

PROVIDERS = ("google", "microsoft")
LABEL = {"google": "구글 캘린더", "microsoft": "아웃룩 캘린더"}
STATE_TTL = 15 * 60_000
MAX_ACCOUNTS = 5
PAST_DAYS = 90
MAX_REMOTE = 3000
start_limit = RateLimiter(30, 15 * 60)
sync_limit = RateLimiter(60, 60 * 60)

G_AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
G_TOKEN = "https://oauth2.googleapis.com/token"
G_API = "https://www.googleapis.com/calendar/v3/calendars/primary/events"
G_SCOPE = "openid email https://www.googleapis.com/auth/calendar.events"
MS_SCOPE = "openid email offline_access User.Read Calendars.ReadWrite"
MS_API = "https://graph.microsoft.com/v1.0"

PAGE_CSP = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'"

# 표(cal_accounts·cal_links·cal_states)는 db.py SCHEMA에 있다 (스키마 14)


# ───────────────────────── 설정·공통 ─────────────────────────


def enabled(s: Settings, provider: str) -> bool:
    if provider == "google":
        return bool(s.google_client_id and s.google_client_secret)
    if provider == "microsoft":
        return bool(s.ms_client_id and s.ms_client_secret)
    return False


def _ms_base(s: Settings) -> str:
    return f"https://login.microsoftonline.com/{s.ms_tenant or 'common'}/oauth2/v2.0"


def redirect_uri(request: Request, s: Settings) -> str:
    return f"{s.public_url or str(request.base_url).rstrip('/')}/api/calsync/callback"


def _zone(tz: str) -> ZoneInfo:
    try:
        return ZoneInfo(tz)
    except (ZoneInfoNotFoundError, ValueError):
        return ZoneInfo("UTC")


class ProviderError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def http_json(method: str, url: str, *, token: str | None = None, body: Any = None, form: dict | None = None, headers: dict | None = None) -> Any:
    """바깥 API 호출 (테스트에서 바꿔 끼운다). 204면 None"""
    h = {"accept": "application/json", **(headers or {})}
    data = None
    if form is not None:
        data = urllib.parse.urlencode(form).encode()
        h["content-type"] = "application/x-www-form-urlencoded"
    elif body is not None:
        data = json.dumps(body).encode()
        h["content-type"] = "application/json"
    if token:
        h["authorization"] = f"Bearer {token}"
    req = urllib.request.Request(url, data=data, headers=h, method=method)
    try:
        with urllib.request.urlopen(req, timeout=20) as r:
            raw = r.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as e:
        detail = e.read()[:300].decode("utf-8", "replace")
        raise ProviderError(e.code, detail) from None
    except (urllib.error.URLError, TimeoutError) as e:
        raise ProviderError(0, str(e)) from None


def _claims(id_token: str) -> dict:
    try:
        p = id_token.split(".")[1]
        return json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4)))
    except (IndexError, ValueError):
        return {}


def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    doc = f"""<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>{html.escape(title)} · note</title><style>
body{{margin:0;font:15px/1.6 -apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;background:#f4f4f2;color:#222;display:flex;min-height:100vh;align-items:center;justify-content:center}}
main{{background:#fff;border-radius:14px;box-shadow:0 4px 24px #0001;padding:32px 28px;max-width:420px;width:calc(100% - 32px);text-align:center}}
h1{{font-size:20px;margin:0 0 12px}}p{{margin:8px 0;color:#555}}b{{color:#111}}
button{{margin-top:14px;height:42px;width:100%;border:0;border-radius:21px;background:#f06a3c;color:#fff;font-size:15px;font-weight:600;cursor:pointer}}
@media (prefers-color-scheme:dark){{body{{background:#1b1b1b;color:#eee}}main{{background:#262626}}p{{color:#aaa}}b{{color:#fff}}}}
</style></head><body><main><h1>{html.escape(title)}</h1>{body}</main></body></html>"""
    return HTMLResponse(doc, status_code=status, headers={"content-security-policy": PAGE_CSP, "cache-control": "no-store"})


# ───────────────────────── 시간·반복 변환 ─────────────────────────


def _iso_utc(ms: int) -> str:
    return datetime.fromtimestamp(ms / 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _local_date(ms: int, tz: str) -> date:
    return datetime.fromtimestamp(ms / 1000, _zone(tz)).date()


def _date_ms(d: date, tz: str) -> int:
    return int(datetime(d.year, d.month, d.day, tzinfo=_zone(tz)).timestamp() * 1000)


def _parse_dt(v: str) -> int:
    s = v.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    s = re.sub(r"(\.\d{6})\d+", r"\1", s)  # Graph: 7자리 소수
    d = datetime.fromisoformat(s)
    if d.tzinfo is None:
        d = d.replace(tzinfo=timezone.utc)
    return int(d.timestamp() * 1000)


FREQS = {"DAILY": "daily", "WEEKLY": "weekly", "MONTHLY": "monthly", "YEARLY": "yearly"}


def rrule_to_repeat(lines: list[str] | None) -> tuple[dict | None, bool]:
    """(repeat, 그대로 표현되나). note는 'interval마다 freq'만 안다"""
    for line in lines or []:
        if not line.upper().startswith("RRULE:"):
            continue
        parts = dict(p.split("=", 1) for p in line[6:].split(";") if "=" in p)
        freq = FREQS.get(parts.get("FREQ", "").upper())
        if not freq:
            return None, False
        try:
            interval = max(1, min(999, int(parts.get("INTERVAL", "1"))))
        except ValueError:
            interval = 1
        exact = set(parts) <= {"FREQ", "INTERVAL", "WKST"} or (freq == "weekly" and set(parts) <= {"FREQ", "INTERVAL", "WKST", "BYDAY"} and "," not in parts.get("BYDAY", ""))
        return {"freq": freq, "interval": interval}, exact
    return None, True


def repeat_to_rrule(r: dict | None) -> list[str]:
    if not r:
        return []
    inv = {v: k for k, v in FREQS.items()}
    return [f"RRULE:FREQ={inv.get(r.get('freq'), 'DAILY')};INTERVAL={int(r.get('interval') or 1)}"]


WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]


def graph_recurrence(r: dict | None, start_ms: int, tz: str) -> dict | None:
    if not r:
        return None
    d = _local_date(start_ms, tz)
    kind = {"daily": "daily", "weekly": "weekly", "monthly": "absoluteMonthly", "yearly": "absoluteYearly"}[r["freq"]]
    pattern: dict[str, Any] = {"type": kind, "interval": int(r.get("interval") or 1)}
    if kind == "weekly":
        pattern["daysOfWeek"] = [WEEKDAYS[d.weekday()]]
    if kind in ("absoluteMonthly", "absoluteYearly"):
        pattern["dayOfMonth"] = d.day
    if kind == "absoluteYearly":
        pattern["month"] = d.month
    return {"pattern": pattern, "range": {"type": "noEnd", "startDate": d.isoformat()}}


def graph_repeat(rec: dict | None) -> tuple[dict | None, bool]:
    if not rec or not isinstance(rec, dict):
        return None, True
    p = rec.get("pattern") or {}
    freq = {"daily": "daily", "weekly": "weekly", "absoluteMonthly": "monthly", "absoluteYearly": "yearly"}.get(p.get("type", ""))
    if not freq:
        return ({"freq": "monthly" if "Monthly" in str(p.get("type")) else "yearly", "interval": int(p.get("interval") or 1)}, False)
    exact = (rec.get("range") or {}).get("type") == "noEnd" and len(p.get("daysOfWeek") or []) <= 1
    return {"freq": freq, "interval": max(1, int(p.get("interval") or 1))}, exact


# ───────────────────────── 제공자 ─────────────────────────


class Remote:
    """바깥 일정 하나를 note 모양으로 (id, updated ms, 지워짐, note 일정 필드, 원래 반복 규칙)"""

    def __init__(self, rid: str, updated: int, deleted: bool, fields: dict | None = None, raw_rec: Any = None, exact: bool = True):
        self.id, self.updated, self.deleted, self.fields, self.raw_rec, self.exact = rid, updated, deleted, fields or {}, raw_rec, exact


class Google:
    name = "google"

    def __init__(self, s: Settings):
        self.s = s

    def auth_url(self, state: str, challenge: str, redirect: str) -> str:
        q = {"client_id": self.s.google_client_id, "redirect_uri": redirect, "response_type": "code", "scope": G_SCOPE, "state": state,
             "access_type": "offline", "prompt": "consent", "include_granted_scopes": "true", "code_challenge": challenge, "code_challenge_method": "S256"}
        return f"{G_AUTH}?{urllib.parse.urlencode(q)}"

    def exchange(self, code: str, verifier: str, redirect: str) -> dict:
        r = http_json("POST", G_TOKEN, form={"code": code, "client_id": self.s.google_client_id, "client_secret": self.s.google_client_secret,
                                            "redirect_uri": redirect, "grant_type": "authorization_code", "code_verifier": verifier})
        return {"access": r["access_token"], "refresh": r.get("refresh_token", ""), "expires": now_ms() + int(r.get("expires_in", 3600)) * 1000,
                "email": _claims(r.get("id_token", "")).get("email", "")}

    def refresh(self, refresh_token: str) -> dict:
        r = http_json("POST", G_TOKEN, form={"client_id": self.s.google_client_id, "client_secret": self.s.google_client_secret,
                                            "refresh_token": refresh_token, "grant_type": "refresh_token"})
        return {"access": r["access_token"], "refresh": r.get("refresh_token") or refresh_token, "expires": now_ms() + int(r.get("expires_in", 3600)) * 1000}

    def to_remote(self, e: dict, tz: str, raw_rec: Any = None) -> dict:
        body: dict[str, Any] = {"summary": e.get("title") or "", "description": e.get("description") or "", "location": e.get("location") or ""}
        if e.get("allDay"):
            body["start"] = {"date": _local_date(e["start"], tz).isoformat()}
            body["end"] = {"date": _local_date(e["end"], tz).isoformat()}
        else:
            body["start"] = {"dateTime": _iso_utc(e["start"]), "timeZone": "UTC"}
            body["end"] = {"dateTime": _iso_utc(e["end"]), "timeZone": "UTC"}
        body["recurrence"] = raw_rec if raw_rec is not None else repeat_to_rrule(e.get("repeat"))
        rem = [m for m in (e.get("reminders") or []) if isinstance(m, int) and 0 <= m <= 40320][:5]
        body["reminders"] = {"useDefault": False, "overrides": [{"method": "popup", "minutes": m} for m in rem]}
        return body

    def from_remote(self, it: dict, tz: str) -> Remote:
        rid = it.get("id", "")
        upd = _parse_dt(it["updated"]) if it.get("updated") else now_ms()
        if it.get("status") == "cancelled" or it.get("recurringEventId"):
            # 반복 중 한 회만 바꾼 것(예외)은 note가 표현하지 못해 건너뛴다(취소된 회차 포함)
            return Remote(rid, upd, it.get("status") == "cancelled" and not it.get("recurringEventId"))
        st, en = it.get("start") or {}, it.get("end") or {}
        all_day = "date" in st
        if all_day:
            start = _date_ms(date.fromisoformat(st["date"]), tz)
            end = _date_ms(date.fromisoformat(en.get("date", st["date"])), tz)
        else:
            start = _parse_dt(st.get("dateTime", ""))
            end = _parse_dt(en.get("dateTime", st.get("dateTime", "")))
        repeat, exact = rrule_to_repeat(it.get("recurrence"))
        rem = it.get("reminders") or {}
        mins = [int(o.get("minutes", 0)) for o in rem.get("overrides") or [] if isinstance(o, dict)][:5]
        fields = {"title": it.get("summary") or "", "description": it.get("description") or "", "location": it.get("location") or "",
                  "start": start, "end": end, "allDay": all_day, "repeat": repeat, "reminders": sorted(set(mins))}
        return Remote(rid, upd, False, fields, it.get("recurrence"), exact)

    def list_changes(self, token: str, sync_token: str | None, tz: str) -> tuple[list[Remote], str | None, bool]:
        """(바뀐 일정, 다음 sync_token, 전체 목록인가)"""
        out: list[Remote] = []
        full = not sync_token
        params: dict[str, str] = {"maxResults": "250", "showDeleted": "true"}
        if sync_token:
            params["syncToken"] = sync_token
        else:
            params["timeMin"] = _iso_utc(now_ms() - PAST_DAYS * 86_400_000)
        page: str | None = None
        while True:
            q = dict(params, **({"pageToken": page} if page else {}))
            try:
                r = http_json("GET", f"{G_API}?{urllib.parse.urlencode(q)}", token=token)
            except ProviderError as e:
                if e.status == 410 and sync_token:  # syncToken 만료 → 처음부터
                    return self.list_changes(token, None, tz)
                raise
            out += [self.from_remote(it, tz) for it in r.get("items") or []]
            page = r.get("nextPageToken")
            if not page or len(out) > MAX_REMOTE:
                return out, r.get("nextSyncToken") or sync_token, full

    def create(self, token: str, body: dict) -> tuple[str, int]:
        r = http_json("POST", G_API, token=token, body=body)
        return r["id"], _parse_dt(r["updated"]) if r.get("updated") else now_ms()

    def update(self, token: str, rid: str, body: dict) -> int:
        r = http_json("PUT", f"{G_API}/{urllib.parse.quote(rid, safe='')}", token=token, body=body)
        return _parse_dt(r["updated"]) if r and r.get("updated") else now_ms()

    def delete(self, token: str, rid: str) -> None:
        try:
            http_json("DELETE", f"{G_API}/{urllib.parse.quote(rid, safe='')}", token=token)
        except ProviderError as e:
            if e.status not in (404, 410):
                raise


class Microsoft:
    name = "microsoft"
    HEAD = {"prefer": 'outlook.timezone="UTC", outlook.body-content-type="text"'}
    SELECT = "id,subject,body,location,start,end,isAllDay,recurrence,reminderMinutesBeforeStart,isReminderOn,lastModifiedDateTime,type,isCancelled"

    def __init__(self, s: Settings):
        self.s = s

    def auth_url(self, state: str, challenge: str, redirect: str) -> str:
        q = {"client_id": self.s.ms_client_id, "redirect_uri": redirect, "response_type": "code", "scope": MS_SCOPE, "state": state,
             "response_mode": "query", "prompt": "select_account", "code_challenge": challenge, "code_challenge_method": "S256"}
        return f"{_ms_base(self.s)}/authorize?{urllib.parse.urlencode(q)}"

    def exchange(self, code: str, verifier: str, redirect: str) -> dict:
        r = http_json("POST", f"{_ms_base(self.s)}/token", form={"client_id": self.s.ms_client_id, "client_secret": self.s.ms_client_secret, "code": code,
                                                               "redirect_uri": redirect, "grant_type": "authorization_code", "code_verifier": verifier, "scope": MS_SCOPE})
        c = _claims(r.get("id_token", ""))
        return {"access": r["access_token"], "refresh": r.get("refresh_token", ""), "expires": now_ms() + int(r.get("expires_in", 3600)) * 1000,
                "email": c.get("email") or c.get("preferred_username") or ""}

    def refresh(self, refresh_token: str) -> dict:
        r = http_json("POST", f"{_ms_base(self.s)}/token", form={"client_id": self.s.ms_client_id, "client_secret": self.s.ms_client_secret,
                                                               "refresh_token": refresh_token, "grant_type": "refresh_token", "scope": MS_SCOPE})
        return {"access": r["access_token"], "refresh": r.get("refresh_token") or refresh_token, "expires": now_ms() + int(r.get("expires_in", 3600)) * 1000}

    def to_remote(self, e: dict, tz: str, raw_rec: Any = None) -> dict:
        body: dict[str, Any] = {"subject": e.get("title") or "", "body": {"contentType": "text", "content": e.get("description") or ""},
                                "location": {"displayName": e.get("location") or ""}, "isAllDay": bool(e.get("allDay"))}
        if e.get("allDay"):
            body["start"] = {"dateTime": f"{_local_date(e['start'], tz).isoformat()}T00:00:00", "timeZone": tz}
            body["end"] = {"dateTime": f"{_local_date(e['end'], tz).isoformat()}T00:00:00", "timeZone": tz}
        else:
            body["start"] = {"dateTime": _iso_utc(e["start"])[:-1], "timeZone": "UTC"}
            body["end"] = {"dateTime": _iso_utc(e["end"])[:-1], "timeZone": "UTC"}
        body["recurrence"] = raw_rec if raw_rec is not None else graph_recurrence(e.get("repeat"), e["start"], tz)
        rem = [m for m in (e.get("reminders") or []) if isinstance(m, int)]
        body["isReminderOn"] = bool(rem)
        if rem:
            body["reminderMinutesBeforeStart"] = min(rem)
        return body

    def from_remote(self, it: dict, tz: str) -> Remote:
        rid = it.get("id", "")
        upd = _parse_dt(it["lastModifiedDateTime"]) if it.get("lastModifiedDateTime") else now_ms()
        if it.get("@removed") or it.get("isCancelled"):
            return Remote(rid, upd, True)
        if it.get("type") in ("occurrence", "exception"):
            return Remote(rid, upd, False)
        st, en = it.get("start") or {}, it.get("end") or {}
        all_day = bool(it.get("isAllDay"))
        if all_day:
            start = _date_ms(date.fromisoformat(st.get("dateTime", "")[:10]), tz)
            end = _date_ms(date.fromisoformat(en.get("dateTime", st.get("dateTime", ""))[:10]), tz)
        else:
            start, end = _parse_dt(st.get("dateTime", "")), _parse_dt(en.get("dateTime", st.get("dateTime", "")))
        repeat, exact = graph_repeat(it.get("recurrence"))
        fields = {"title": it.get("subject") or "", "description": ((it.get("body") or {}).get("content") or "").strip(),
                  "location": (it.get("location") or {}).get("displayName") or "", "start": start, "end": end, "allDay": all_day,
                  "repeat": repeat, "reminders": [int(it.get("reminderMinutesBeforeStart") or 0)] if it.get("isReminderOn") else []}
        return Remote(rid, upd, False, fields, it.get("recurrence"), exact)

    def list_changes(self, token: str, sync_token: str | None, tz: str) -> tuple[list[Remote], str | None, bool]:
        # Graph는 반복 원본(seriesMaster)까지 주는 변경 목록이 없어 매번 전체를 읽고, 사라진 것은 지운 것으로 본다
        url: str | None = f"{MS_API}/me/calendar/events?{urllib.parse.urlencode({'$top': '100', '$select': self.SELECT})}"
        out: list[Remote] = []
        while url and len(out) <= MAX_REMOTE:
            r = http_json("GET", url, token=token, headers=self.HEAD)
            out += [self.from_remote(it, tz) for it in r.get("value") or []]
            url = r.get("@odata.nextLink")
        return out, None, url is None

    def create(self, token: str, body: dict) -> tuple[str, int]:
        r = http_json("POST", f"{MS_API}/me/calendar/events", token=token, body=body, headers=self.HEAD)
        return r["id"], _parse_dt(r["lastModifiedDateTime"]) if r.get("lastModifiedDateTime") else now_ms()

    def update(self, token: str, rid: str, body: dict) -> int:
        r = http_json("PATCH", f"{MS_API}/me/events/{urllib.parse.quote(rid, safe='')}", token=token, body=body, headers=self.HEAD)
        return _parse_dt(r["lastModifiedDateTime"]) if r and r.get("lastModifiedDateTime") else now_ms()

    def delete(self, token: str, rid: str) -> None:
        try:
            http_json("DELETE", f"{MS_API}/me/events/{urllib.parse.quote(rid, safe='')}", token=token)
        except ProviderError as e:
            if e.status not in (404, 410):
                raise


def provider(s: Settings, name: str) -> Google | Microsoft:
    return Google(s) if name == "google" else Microsoft(s)


# ───────────────────────── 동기화 ─────────────────────────


def _save_event(c: sqlite3.Connection, user_id: str, ev: dict) -> None:
    n = bump_usn(c, user_id)
    data = json.dumps({k: v for k, v in ev.items() if k not in ("usn", "dirty")}, ensure_ascii=False, separators=(",", ":"))
    c.execute(
        "insert into sync_entities (user_id, kind, guid, usn, data) values (?, 'event', ?, ?, ?) "
        "on conflict (user_id, kind, guid) do update set usn = excluded.usn, data = excluded.data",
        (user_id, ev["guid"], n, data),
    )
    c.execute("delete from sync_expunged where user_id = ? and kind = 'event' and guid = ?", (user_id, ev["guid"]))


def _expunge_event(c: sqlite3.Connection, user_id: str, guid: str) -> None:
    if c.execute("delete from sync_entities where user_id = ? and kind = 'event' and guid = ?", (user_id, guid)).rowcount:
        n = bump_usn(c, user_id)
        c.execute("insert or replace into sync_expunged (user_id, kind, guid, usn) values (?, 'event', ?, ?)", (user_id, guid, n))


def _token(c: sqlite3.Connection, s: Settings, acc: sqlite3.Row) -> str:
    if acc["access_token"] and acc["expires_at"] > now_ms() + 60_000:
        return acc["access_token"]
    if not acc["refresh_token"]:
        raise ProviderError(401, "다시 연결이 필요합니다.")
    t = provider(s, acc["provider"]).refresh(acc["refresh_token"])
    with db.write(c):
        c.execute("update cal_accounts set access_token = ?, refresh_token = ?, expires_at = ? where id = ?", (t["access"], t["refresh"], t["expires"], acc["id"]))
    return t["access"]


_locks_guard = threading.Lock()
_locks: dict[str, threading.Lock] = {}


def sync_account(c: sqlite3.Connection, s: Settings, account_id: str) -> dict:
    """한 계정을 맞춘다. {pulled, pushed, deleted}
    같은 계정을 두 곳(자동·'지금 맞추기')에서 한꺼번에 맞추면 같은 일정을 두 번 보낼 수 있어 계정마다 한 번에 하나씩"""
    with _locks_guard:
        lock = _locks.setdefault(account_id, threading.Lock())
    with lock:
        return _sync_account(c, s, account_id)


def _sync_account(c: sqlite3.Connection, s: Settings, account_id: str) -> dict:
    acc = c.execute("select * from cal_accounts where id = ?", (account_id,)).fetchone()
    if acc is None:
        raise HTTPException(404, "없는 연결입니다.")
    p = provider(s, acc["provider"])
    uid, tz = acc["user_id"], acc["tz"]
    stats = {"pulled": 0, "pushed": 0, "deleted": 0}
    try:
        token = _token(c, s, acc)
        remotes, next_token, full = p.list_changes(token, acc["sync_token"], tz)
        # 1) 가져오기
        with db.write(c):
            links = {r["remote_id"]: r for r in c.execute("select * from cal_links where account_id = ?", (account_id,))}
            seen: set[str] = set()
            for rm in remotes:
                if not rm.id:
                    continue
                seen.add(rm.id)
                link = links.get(rm.id)
                if rm.deleted:
                    if link:
                        _expunge_event(c, uid, link["event_guid"])
                        c.execute("delete from cal_links where account_id = ? and event_guid = ?", (account_id, link["event_guid"]))
                        stats["deleted"] += 1
                    continue
                if not rm.fields:
                    continue  # 반복의 한 회차 등
                row = c.execute("select data from sync_entities where user_id = ? and kind = 'event' and guid = ?", (uid, link["event_guid"])).fetchone() if link else None
                local = json.loads(row["data"]) if row else None
                if link and local is None:
                    continue  # note에서 지운 일정 → 아래 보내기에서 바깥도 지운다
                if link and rm.updated <= link["remote_updated"]:
                    continue  # 바깥은 그대로
                if local and link and int(local.get("updated") or 0) > link["local_updated"] and int(local.get("updated") or 0) > rm.updated:
                    continue  # 둘 다 고쳤고 note 쪽이 나중 → 보내기에서 덮는다
                t = now_ms()
                guid = link["event_guid"] if link else str(uuid.uuid4())
                ev = {**(local or {"guid": guid, "noteGuid": None, "created": t}), **rm.fields, "guid": guid, "updated": t,
                      "external": {"provider": acc["provider"], "account": account_id}}
                _save_event(c, uid, ev)
                extra = json.dumps({"rec": rm.raw_rec, "repeat": rm.fields.get("repeat")}) if not rm.exact else None
                c.execute(
                    "insert into cal_links (account_id, event_guid, remote_id, remote_updated, local_updated, extra) values (?, ?, ?, ?, ?, ?) "
                    "on conflict (account_id, event_guid) do update set remote_id = excluded.remote_id, remote_updated = excluded.remote_updated, "
                    "local_updated = excluded.local_updated, extra = excluded.extra",
                    (account_id, guid, rm.id, rm.updated, t, extra),
                )
                stats["pulled"] += 1
            if full:
                # 전체 목록에 없는 연결 = 바깥에서 지운 것 (기간 밖 옛 일정은 남겨 둔다)
                cutoff = now_ms() - PAST_DAYS * 86_400_000
                for rid, link in links.items():
                    if rid in seen:
                        continue
                    row = c.execute("select data from sync_entities where user_id = ? and kind = 'event' and guid = ?", (uid, link["event_guid"])).fetchone()
                    ev = json.loads(row["data"]) if row else None
                    if ev and not ev.get("repeat") and int(ev.get("end") or 0) < cutoff and acc["provider"] == "google":
                        continue
                    if ev:
                        _expunge_event(c, uid, link["event_guid"])
                        stats["deleted"] += 1
                    c.execute("delete from cal_links where account_id = ? and event_guid = ?", (account_id, link["event_guid"]))
            c.execute("update cal_accounts set sync_token = ? where id = ?", (next_token, account_id))

        # 2) 보내기 (바깥 호출은 트랜잭션 밖에서)
        links = {r["event_guid"]: r for r in c.execute("select * from cal_links where account_id = ?", (account_id,))}
        events = [json.loads(r["data"]) for r in c.execute("select data from sync_entities where user_id = ? and kind = 'event'", (uid,))]
        for ev in events:
            ext = ev.get("external") or {}
            link = links.pop(ev["guid"], None)
            mine_here = ext.get("account") == account_id
            if link is None:
                # 아직 바깥에 없는 note 일정: 다른 계정에서 온 것이면 보내지 않고, 새 일정 보내기가 켜진 계정에만
                if ext.get("account") or not acc["push_new"]:
                    continue
                if ev.get("start") is None or ev.get("end") is None:
                    continue
                rid, rup = p.create(token, p.to_remote(ev, tz))
                with db.write(c):
                    c.execute("insert or replace into cal_links (account_id, event_guid, remote_id, remote_updated, local_updated) values (?, ?, ?, ?, ?)",
                              (account_id, ev["guid"], rid, rup, int(ev.get("updated") or 0)))
                    cur = c.execute("select data from sync_entities where user_id = ? and kind = 'event' and guid = ?", (uid, ev["guid"])).fetchone()
                    if cur:
                        d = json.loads(cur["data"])
                        if int(d.get("updated") or 0) == int(ev.get("updated") or 0) and not d.get("external"):
                            d["external"] = {"provider": acc["provider"], "account": account_id}
                            _save_event(c, uid, d)
                stats["pushed"] += 1
            elif int(ev.get("updated") or 0) > link["local_updated"] and (mine_here or not ext.get("account")):
                raw = None
                if link["extra"]:
                    x = json.loads(link["extra"])
                    if x.get("repeat") == ev.get("repeat"):
                        raw = x.get("rec")  # 반복을 안 고쳤으면 바깥의 원래 규칙(요일 여러 개 등)을 지킨다
                rup = p.update(token, link["remote_id"], p.to_remote(ev, tz, raw))
                with db.write(c):
                    c.execute("update cal_links set remote_updated = ?, local_updated = ? where account_id = ? and event_guid = ?",
                              (rup, int(ev.get("updated") or 0), account_id, ev["guid"]))
                stats["pushed"] += 1
        # note에서 지운 일정 (연결은 남아 있는데 일정이 없음)
        for guid, link in links.items():
            p.delete(token, link["remote_id"])
            with db.write(c):
                c.execute("delete from cal_links where account_id = ? and event_guid = ?", (account_id, guid))
            stats["deleted"] += 1
        with db.write(c):
            c.execute("update cal_accounts set last_sync = ?, last_error = null where id = ?", (now_ms(), account_id))
    except ProviderError as e:
        msg = "다시 연결해 주세요 (권한이 끊겼습니다)." if e.status in (400, 401, 403) else f"{LABEL[acc['provider']]}에 연결하지 못했습니다."
        log.warning("캘린더 동기화 실패 %s %s: %s", acc["provider"], e.status, str(e)[:200])
        with db.write(c):
            c.execute("update cal_accounts set last_error = ?, last_sync = ? where id = ?", (msg, now_ms(), account_id))
        raise HTTPException(502, msg) from None
    return stats


def sync_all(c: sqlite3.Connection, s: Settings) -> None:
    for r in c.execute("select id from cal_accounts").fetchall():
        try:
            sync_account(c, s, r["id"])
        except HTTPException:
            pass
        except Exception:  # noqa: BLE001 — 한 계정 문제로 다른 계정이 멈추지 않게
            log.exception("캘린더 동기화 중 오류")


NUDGE_DELAY = 5.0  # note에서 일정을 고친 뒤 몇 초 모았다가 바깥으로 보낸다
FIRST_DELAY = 30.0  # 서버가 (다시) 켜진 뒤 첫 맞추기까지
_nudge_cv = threading.Condition()
_nudged: dict[str, float] = {}  # user_id → 맞출 시각 (time.monotonic)
_running = False


def nudge(user_id: str) -> None:
    """note에서 일정이 바뀌었으니 곧 그 사람 계정을 맞추라고 알린다 (자동 동기화가 꺼져 있으면 아무것도 안 함)"""
    if not _running:
        return
    with _nudge_cv:
        _nudged.setdefault(user_id, time.monotonic() + NUDGE_DELAY)
        _nudge_cv.notify()


def _sync_user(s: Settings, user_id: str | None) -> None:
    try:
        c = db.connect(s.database)
        try:
            if user_id is None:
                sync_all(c, s)
            else:
                for r in c.execute("select id from cal_accounts where user_id = ?", (user_id,)).fetchall():
                    try:
                        sync_account(c, s, r["id"])
                    except HTTPException:
                        pass
        finally:
            c.close()
    except Exception:  # noqa: BLE001
        log.exception("캘린더 자동 동기화 실패")


def start_background(s: Settings) -> Callable[[], None]:
    """주기적으로 모든 계정을 맞추는 스레드. 서버가 켜진 직후 한 번, note에서 일정이 바뀌면(nudge) 그 사람 것을 곧바로도 맞춘다.
    멈추는 함수를 돌려준다"""
    global _running
    minutes = s.calsync_minutes
    stop = threading.Event()
    if minutes <= 0 or not (enabled(s, "google") or enabled(s, "microsoft")):
        return stop.set
    _running = True

    def loop():
        next_all = time.monotonic() + FIRST_DELAY  # 다시 켜질 때마다 15분을 처음부터 기다리지 않게
        while not stop.is_set():
            with _nudge_cv:
                now = time.monotonic()
                due = [u for u, t in _nudged.items() if t <= now]
                for u in due:
                    del _nudged[u]
                if not due and now < next_all:
                    _nudge_cv.wait(min([next_all - now, *(t - now for t in _nudged.values())]))
                    continue
            if stop.is_set():
                break
            if time.monotonic() >= next_all:
                _sync_user(s, None)
                next_all = time.monotonic() + minutes * 60
            else:
                for u in due:
                    _sync_user(s, u)

    def halt():
        global _running
        _running = False
        stop.set()
        with _nudge_cv:
            _nudge_cv.notify_all()

    threading.Thread(target=loop, name="calsync", daemon=True).start()
    return halt


# ───────────────────────── API ─────────────────────────


def _out(r: sqlite3.Row) -> dict:
    return {"id": r["id"], "provider": r["provider"], "label": LABEL[r["provider"]], "email": r["email"], "pushNew": bool(r["push_new"]),
            "lastSync": r["last_sync"], "lastError": r["last_error"], "tz": r["tz"]}


@router.get("")
def list_accounts(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    rows = c.execute("select * from cal_accounts where user_id = ? order by created_at", (user.id,)).fetchall()
    return {"providers": {p: enabled(s, p) for p in PROVIDERS}, "accounts": [_out(r) for r in rows]}


class StartIn(BaseModel):
    provider: str
    tz: str = "UTC"


@router.post("/start")
def start(body: StartIn, request: Request, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    if body.provider not in PROVIDERS or not enabled(s, body.provider):
        raise HTTPException(404, "이 서버에서는 그 캘린더 연결을 켜지 않았습니다.")
    start_limit.check(user.id)
    tz = body.tz if _zone(body.tz).key == body.tz else "UTC"
    state = secrets.token_urlsafe(24)
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
    with db.write(c):
        c.execute("delete from cal_states where created_at < ?", (now_ms() - STATE_TTL,))
        if c.execute("select count(*) from cal_accounts where user_id = ?", (user.id,)).fetchone()[0] >= MAX_ACCOUNTS:
            raise HTTPException(422, f"캘린더는 {MAX_ACCOUNTS}개까지 연결할 수 있습니다.")
        c.execute("insert into cal_states (state, user_id, provider, tz, verifier, created_at) values (?, ?, ?, ?, ?, ?)",
                  (state, user.id, body.provider, tz, verifier, now_ms()))
    return {"url": provider(s, body.provider).auth_url(state, challenge, redirect_uri(request, s))}


@router.get("/callback")
def callback(request: Request, state: str = "", code: str = "", error: str = "", c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    st = c.execute("select * from cal_states where state = ?", (state,)).fetchone() if state else None
    if st is None or st["created_at"] < now_ms() - STATE_TTL:
        return _page("연결하지 못했습니다", "<p>연결 요청이 만료됐습니다. note에서 다시 시도해 주세요.</p>", 400)
    if error or not code:
        with db.write(c):
            c.execute("delete from cal_states where state = ?", (state,))
        return _page("연결을 취소했습니다", "<p>note로 돌아가세요.</p>")
    try:
        t = provider(s, st["provider"]).exchange(code, st["verifier"], redirect_uri(request, s))
    except (ProviderError, KeyError):
        return _page("연결하지 못했습니다", f"<p>{LABEL[st['provider']]}가 허용을 받아 주지 않았습니다. 다시 시도해 주세요.</p>", 400)
    if not t.get("refresh"):
        return _page("연결하지 못했습니다", "<p>오프라인 접근 권한을 받지 못했습니다. 다시 시도해 주세요.</p>", 400)
    pending = secrets.token_urlsafe(24)
    with db.write(c):
        c.execute("update cal_states set pending = ?, verifier = ? where state = ?", (hashlib.sha256(pending.encode()).hexdigest(), json.dumps(t), state))
    owner = c.execute("select email from users where id = ?", (st["user_id"],)).fetchone()
    return _page(
        f"{LABEL[st['provider']]} 연결",
        f"<p><b>{html.escape(t.get('email') or '이 계정')}</b>의 캘린더를 note 계정 <b>{html.escape(owner['email'] if owner else '')}</b>에 연결할까요?</p>"
        "<p>일정이 양쪽에서 같이 바뀝니다. 내가 연결을 시작하지 않았다면 이 창을 닫으세요.</p>"
        f'<form method="post" action="/api/calsync/approve"><input type="hidden" name="state" value="{html.escape(state)}">'
        f'<input type="hidden" name="pending" value="{html.escape(pending)}"><button type="submit">연결하기</button></form>',
    )


@router.post("/approve")
async def approve(request: Request, c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    form = urllib.parse.parse_qs((await request.body()).decode(errors="replace"))
    state, pending = (form.get("state") or [""])[0], (form.get("pending") or [""])[0]
    # 아래는 DB 쓰기와 구글·아웃룩 첫 동기화(네트워크, 수 초)라 이벤트 루프 밖에서 돌린다 (그동안 다른 요청이 멈추지 않게)
    return await run_in_threadpool(_approve, c, s, state, pending)


def _approve(c: sqlite3.Connection, s: Settings, state: str, pending: str):
    with db.write(c):
        st = c.execute("select * from cal_states where state = ?", (state,)).fetchone()
        if st is None or not st["pending"] or not secrets.compare_digest(st["pending"], hashlib.sha256(pending.encode()).hexdigest()) or st["created_at"] < now_ms() - STATE_TTL:
            return _page("연결하지 못했습니다", "<p>요청이 만료됐습니다. note에서 다시 시도해 주세요.</p>", 400)
        t = json.loads(st["verifier"])
        c.execute("delete from cal_states where state = ?", (state,))
        same = c.execute("select id from cal_accounts where user_id = ? and provider = ? and email = ?", (st["user_id"], st["provider"], t.get("email") or "")).fetchone()
        first = c.execute("select count(*) from cal_accounts where user_id = ?", (st["user_id"],)).fetchone()[0] == 0
        if same:
            aid = same["id"]
            c.execute("update cal_accounts set access_token = ?, refresh_token = ?, expires_at = ?, tz = ?, last_error = null where id = ?",
                      (t["access"], t["refresh"], t["expires"], st["tz"], aid))
        else:
            aid = secrets.token_urlsafe(12)
            c.execute(
                "insert into cal_accounts (id, user_id, provider, email, tz, access_token, refresh_token, expires_at, push_new, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (aid, st["user_id"], st["provider"], t.get("email") or "", st["tz"], t["access"], t["refresh"], t["expires"], 1 if first else 0, now_ms()),
            )
    try:
        sync_account(c, s, aid)
    except HTTPException:
        pass
    home = s.public_url or ""
    link = f'<p><a href="{html.escape(home)}/?calsync=done">note 열기</a></p>' if home else ""
    return _page("연결했습니다", f"<p>{LABEL[st['provider']]} 일정이 note에 들어왔습니다. 이 창을 닫고 note로 돌아가세요.</p>{link}")


def _mine(c: sqlite3.Connection, user: User, aid: str) -> sqlite3.Row:
    r = c.execute("select * from cal_accounts where id = ? and user_id = ?", (aid, user.id)).fetchone()
    if r is None:
        raise HTTPException(404, "없는 연결입니다.")
    return r


@router.post("/{aid}/sync")
def sync_now(aid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    _mine(c, user, aid)
    sync_limit.check(user.id)
    return sync_account(c, s, aid)


class PatchIn(BaseModel):
    pushNew: bool | None = None


@router.patch("/{aid}")
def patch(aid: str, body: PatchIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.write(c):
        _mine(c, user, aid)
        if body.pushNew is not None:
            if body.pushNew:
                c.execute("update cal_accounts set push_new = 0 where user_id = ?", (user.id,))
            c.execute("update cal_accounts set push_new = ? where id = ?", (1 if body.pushNew else 0, aid))
    return {"ok": True}


@router.delete("/{aid}")
def disconnect(aid: str, keep: bool = True, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    with db.write(c):
        _mine(c, user, aid)
        removed = 0
        for r in c.execute("select data from sync_entities where user_id = ? and kind = 'event'", (user.id,)).fetchall():
            ev = json.loads(r["data"])
            if (ev.get("external") or {}).get("account") != aid:
                continue
            if keep:
                ev.pop("external", None)
                ev["updated"] = now_ms()
                _save_event(c, user.id, ev)
            else:
                _expunge_event(c, user.id, ev["guid"])
                removed += 1
        c.execute("delete from cal_accounts where id = ?", (aid,))
    return {"ok": True, "removed": removed}
