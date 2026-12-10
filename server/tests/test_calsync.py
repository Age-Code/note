"""구글·아웃룩 캘린더 양방향 동기화 (바깥 API는 가짜로 바꿔 끼운다)."""
import base64
import json
import re
import urllib.parse
import uuid

import pytest

from app import calsync
from test_auth import h
from test_files import confirmed
from test_nbshare import put

HOUR = 3_600_000


def _idtoken(email: str) -> str:
    p = base64.urlsafe_b64encode(json.dumps({"email": email}).encode()).decode().rstrip("=")
    return f"x.{p}.y"


class FakeGoogle:
    """구글 캘린더 API 흉내: events 목록(syncToken), 만들기·고치기·지우기"""

    def __init__(self):
        self.events: dict[str, dict] = {}
        self.clock = 1_000
        self.calls: list[tuple[str, str]] = []
        self.last_sync = 0

    def stamp(self) -> str:
        self.clock += 1
        return f"2026-12-09T00:00:{self.clock % 60:02d}.{self.clock:06d}Z"

    def add(self, **kw) -> dict:
        rid = kw.pop("id", None) or uuid.uuid4().hex
        ev = {"id": rid, "status": "confirmed", "updated": self.stamp(), "_t": self.clock, **kw}
        self.events[rid] = ev
        return ev

    def __call__(self, method, url, *, token=None, body=None, form=None, headers=None):
        self.calls.append((method, url))
        if url == calsync.G_TOKEN:
            assert form["client_id"] == "gid"
            if form["grant_type"] == "authorization_code":
                assert form["code"] == "good" and form["code_verifier"]
                return {"access_token": "acc", "refresh_token": "ref", "expires_in": 3600, "id_token": _idtoken("me@gmail.com")}
            return {"access_token": "acc2", "expires_in": 3600}
        assert token in ("acc", "acc2")
        path, _, q = url.partition("?")
        params = dict(urllib.parse.parse_qsl(q))
        if method == "GET":
            since = int(params["syncToken"]) if "syncToken" in params else -1
            items = [{k: v for k, v in e.items() if k != "_t"} for e in self.events.values() if e["_t"] > since and (since >= 0 or e["status"] != "cancelled")]
            return {"items": items, "nextSyncToken": str(self.clock)}
        if method == "POST":
            return {k: v for k, v in self.add(**body).items() if k != "_t"}
        rid = urllib.parse.unquote(path.rsplit("/", 1)[1])
        if method == "PUT":
            ev = self.events[rid]
            ev.update(body, updated=self.stamp(), _t=self.clock)
            return {k: v for k, v in ev.items() if k != "_t"}
        if method == "DELETE":
            self.events[rid].update(status="cancelled", updated=self.stamp(), _t=self.clock)
            return None
        raise AssertionError(url)


@pytest.fixture
def g(monkeypatch):
    fake = FakeGoogle()
    monkeypatch.setattr(calsync, "http_json", fake)
    return fake


def connect(c, token, provider="google"):
    r = c.post("/api/calsync/start", json={"provider": provider, "tz": "Asia/Seoul"}, headers=h(token)).json()
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(r["url"]).query))
    assert q["code_challenge_method"] == "S256" and "calendar" in q["scope"].lower()
    page = c.get("/api/calsync/callback", params={"state": q["state"], "code": "good"})
    assert page.status_code == 200 and "연결할까요" in page.text
    pending = re.search(r'name="pending" value="([^"]+)"', page.text).group(1)
    return q["state"], pending


def events(c, token):
    ch = c.get("/api/sync/chunk", params={"afterUsn": 0, "kinds": "event"}, headers=h(token)).json()
    return {i["entity"]["guid"]: i["entity"] for i in ch["items"] if i.get("entity")}


def test_google_two_way(make_client, g):
    c = make_client(google_client_id="gid", google_client_secret="gsec", calsync_minutes=0)
    a = confirmed(c, "a@example.com")
    ta = a["token"]
    assert c.get("/api/calsync", headers=h(ta)).json()["providers"] == {"google": True, "microsoft": False}
    assert c.post("/api/calsync/start", json={"provider": "microsoft"}, headers=h(ta)).status_code == 404
    # note에 먼저 있던 일정 (연결하면 첫 계정이라 '새 일정 보내기'가 켜져 바깥으로 간다)
    mine = str(uuid.uuid4())
    put(c, ta, "event", mine, {"title": "치과", "start": 10 * HOUR, "end": 11 * HOUR, "allDay": False, "updated": 5})
    g.add(id="r1", summary="팀 회의", start={"dateTime": "2026-12-10T01:00:00Z"}, end={"dateTime": "2026-12-10T02:00:00Z"},
          recurrence=["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"], reminders={"overrides": [{"method": "popup", "minutes": 10}]})
    g.add(id="r2", summary="휴가", start={"date": "2026-12-24"}, end={"date": "2026-12-26"})
    state, pending = connect(c, ta)
    # 확인 없이(남이 만든 주소) 붙지 않는다
    assert c.post("/api/calsync/approve", content=f"state={state}&pending=wrong", headers={"content-type": "application/x-www-form-urlencoded"}).status_code == 400
    r = c.post("/api/calsync/approve", content=f"state={state}&pending={pending}", headers={"content-type": "application/x-www-form-urlencoded"})
    assert r.status_code == 200 and "연결했습니다" in r.text
    accs = c.get("/api/calsync", headers=h(ta)).json()["accounts"]
    assert len(accs) == 1 and accs[0]["email"] == "me@gmail.com" and accs[0]["pushNew"] and accs[0]["lastError"] is None
    aid = accs[0]["id"]
    evs = events(c, ta)
    by = {e["title"]: e for e in evs.values()}
    assert set(by) == {"치과", "팀 회의", "휴가"}
    assert by["팀 회의"]["repeat"] == {"freq": "weekly", "interval": 1} and by["팀 회의"]["reminders"] == [10]
    assert by["휴가"]["allDay"] and by["휴가"]["end"] - by["휴가"]["start"] == 2 * 24 * HOUR
    assert by["팀 회의"]["external"] == {"provider": "google", "account": aid}
    assert by["치과"]["external"]["account"] == aid  # 보낸 일정도 이 계정 것으로 표시
    sent = next(e for e in g.events.values() if e.get("summary") == "치과")
    assert sent["start"]["dateTime"] == "1970-01-01T10:00:00Z"

    # note에서 고치기 → 바깥으로 (반복을 안 고쳤으니 원래 규칙 MO,WE 유지)
    meet = by["팀 회의"]
    put(c, ta, "event", meet["guid"], {**{k: v for k, v in meet.items() if k not in ("guid", "usn")}, "title": "팀 회의 (2층)", "updated": 10**13}, meet["usn"])
    st = c.post(f"/api/calsync/{aid}/sync", headers=h(ta)).json()
    assert st["pushed"] == 1
    assert g.events["r1"]["summary"] == "팀 회의 (2층)" and g.events["r1"]["recurrence"] == ["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"]

    # 바깥에서 고치기·지우기 → note로
    g.events["r2"].update(summary="겨울 휴가", updated=g.stamp(), _t=g.clock)
    g.events["r2"]["updated"] = "2099-01-01T00:00:00Z"
    g.events[sent["id"]].update(status="cancelled", updated="2099-01-01T00:00:00Z", _t=g.clock + 1)
    g.clock += 1
    st = c.post(f"/api/calsync/{aid}/sync", headers=h(ta)).json()
    assert st == {"pulled": 1, "pushed": 0, "deleted": 1}
    titles = {e["title"] for e in events(c, ta).values()}
    assert titles == {"팀 회의 (2층)", "겨울 휴가"}

    # note에서 지우기 → 바깥도
    c.delete(f"/api/sync/event/{meet['guid']}", headers=h(ta))
    st = c.post(f"/api/calsync/{aid}/sync", headers=h(ta)).json()
    assert st["deleted"] == 1 and g.events["r1"]["status"] == "cancelled"

    # 남의 연결은 못 건드린다
    b = confirmed(c, "b@example.com")
    assert c.post(f"/api/calsync/{aid}/sync", headers=h(b["token"])).status_code == 404
    assert c.delete(f"/api/calsync/{aid}", headers=h(b["token"])).status_code == 404

    # 끊기: 가져온 일정은 남기되 연결 표시를 뗀다
    assert c.delete(f"/api/calsync/{aid}", params={"keep": True}, headers=h(ta)).json()["removed"] == 0
    left = list(events(c, ta).values())
    assert [e["title"] for e in left] == ["겨울 휴가"] and "external" not in left[0]
    assert c.get("/api/calsync", headers=h(ta)).json()["accounts"] == []


def test_token_refresh_and_errors(make_client, g):
    c = make_client(google_client_id="gid", google_client_secret="gsec", calsync_minutes=0)
    ta = confirmed(c, "a@example.com")["token"]
    state, pending = connect(c, ta)
    c.post("/api/calsync/approve", content=f"state={state}&pending={pending}", headers={"content-type": "application/x-www-form-urlencoded"})
    aid = c.get("/api/calsync", headers=h(ta)).json()["accounts"][0]["id"]
    # 다 쓴 상태 주소는 다시 못 쓴다
    assert c.post("/api/calsync/approve", content=f"state={state}&pending={pending}", headers={"content-type": "application/x-www-form-urlencoded"}).status_code == 400
    # 만료된 토큰 → 새로 받기
    import sqlite3
    db = sqlite3.connect(c.app.state.settings.database)
    db.execute("update cal_accounts set expires_at = 0")
    db.commit()
    c.post(f"/api/calsync/{aid}/sync", headers=h(ta))
    assert db.execute("select access_token from cal_accounts").fetchone()[0] == "acc2"
    # 바깥이 권한을 거두면 오류를 남긴다
    def denied(*a, **k):
        raise calsync.ProviderError(401, "revoked")
    calsync.http_json = denied
    try:
        assert c.post(f"/api/calsync/{aid}/sync", headers=h(ta)).status_code == 502
    finally:
        calsync.http_json = g
    assert "다시 연결" in c.get("/api/calsync", headers=h(ta)).json()["accounts"][0]["lastError"]
    # 취소하고 돌아오면
    r = c.post("/api/calsync/start", json={"provider": "google"}, headers=h(ta)).json()
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlparse(r["url"]).query))
    assert "취소" in c.get("/api/calsync/callback", params={"state": q["state"], "error": "access_denied"}).text


def test_outlook(make_client, monkeypatch):
    store: dict[str, dict] = {
        "m1": {"id": "m1", "subject": "주간 보고", "body": {"content": " 메모 "}, "location": {"displayName": "3층"}, "isAllDay": False,
               "start": {"dateTime": "2026-12-10T00:00:00.0000000"}, "end": {"dateTime": "2026-12-10T00:30:00.0000000"},
               "recurrence": {"pattern": {"type": "weekly", "interval": 2, "daysOfWeek": ["thursday"]}, "range": {"type": "noEnd"}},
               "isReminderOn": True, "reminderMinutesBeforeStart": 15, "lastModifiedDateTime": "2026-12-01T00:00:00Z", "type": "seriesMaster"},
    }

    def fake(method, url, *, token=None, body=None, form=None, headers=None):
        if url.endswith("/token"):
            assert "login.microsoftonline.com/common" in url
            return {"access_token": "t", "refresh_token": "r", "expires_in": 3600, "id_token": _idtoken("me@outlook.com")}
        if method == "GET":
            assert headers and "UTC" in headers["prefer"]
            return {"value": list(store.values())}
        if method == "POST":
            rid = uuid.uuid4().hex
            store[rid] = {**body, "id": rid, "lastModifiedDateTime": "2026-12-02T00:00:00Z", "type": "singleInstance"}
            return store[rid]
        rid = urllib.parse.unquote(url.rsplit("/", 1)[1])
        if method == "PATCH":
            store[rid].update(body, lastModifiedDateTime="2026-12-03T00:00:00Z")
            return store[rid]
        store.pop(rid, None)
        return None

    monkeypatch.setattr(calsync, "http_json", fake)
    c = make_client(ms_client_id="mid", ms_client_secret="msec", calsync_minutes=0)
    ta = confirmed(c, "a@example.com")["token"]
    put(c, ta, "event", str(uuid.uuid4()), {"title": "점심", "start": 0, "end": HOUR, "allDay": False, "repeat": {"freq": "monthly", "interval": 1}, "updated": 1})
    state, pending = connect(c, ta, "microsoft")
    c.post("/api/calsync/approve", content=f"state={state}&pending={pending}", headers={"content-type": "application/x-www-form-urlencoded"})
    by = {e["title"]: e for e in events(c, ta).values()}
    w = by["주간 보고"]
    assert w["repeat"] == {"freq": "weekly", "interval": 2} and w["reminders"] == [15] and w["location"] == "3층" and w["description"] == "메모"
    assert w["start"] == 1796860800000  # 2026-12-10T00:00Z
    lunch = next(e for e in store.values() if e.get("subject") == "점심")
    assert lunch["recurrence"]["pattern"] == {"type": "absoluteMonthly", "interval": 1, "dayOfMonth": 1}
    # 아웃룩에서 지우면(목록에서 사라짐) note에서도
    store.pop("m1")
    aid = c.get("/api/calsync", headers=h(ta)).json()["accounts"][0]["id"]
    assert c.post(f"/api/calsync/{aid}/sync", headers=h(ta)).json()["deleted"] == 1
    assert {e["title"] for e in events(c, ta).values()} == {"점심"}


def test_rrule_helpers():
    assert calsync.rrule_to_repeat(["RRULE:FREQ=DAILY;INTERVAL=3"]) == ({"freq": "daily", "interval": 3}, True)
    assert calsync.rrule_to_repeat(["RRULE:FREQ=WEEKLY;BYDAY=MO,WE"])[1] is False
    assert calsync.rrule_to_repeat(["RRULE:FREQ=HOURLY"]) == (None, False)
    assert calsync.repeat_to_rrule({"freq": "yearly", "interval": 1}) == ["RRULE:FREQ=YEARLY;INTERVAL=1"]


def test_note_change_pushes_soon(make_client, g, monkeypatch):
    """자동 동기화가 켜져 있으면 note에서 일정을 바꾸자마자(몇 초 안에) 구글로 간다 — 15분 주기를 기다리지 않는다"""
    import time

    monkeypatch.setattr(calsync, "NUDGE_DELAY", 0.1)
    monkeypatch.setattr(calsync, "FIRST_DELAY", 3600.0)
    c = make_client(google_client_id="gid", google_client_secret="gsec", calsync_minutes=15)
    with c:
        ta = confirmed(c, "a@example.com")["token"]
        state, pending = connect(c, ta)
        c.post("/api/calsync/approve", content=f"state={state}&pending={pending}", headers={"content-type": "application/x-www-form-urlencoded"})
        gid = str(uuid.uuid4())
        put(c, ta, "event", gid, {"title": "새 일정", "start": 10 * HOUR, "end": 11 * HOUR, "allDay": False, "updated": 5})
        for _ in range(50):
            if any(e.get("summary") == "새 일정" for e in g.events.values()):
                break
            time.sleep(0.1)
        assert any(e.get("summary") == "새 일정" for e in g.events.values())
    assert not calsync._running  # 서버를 끄면 멈춘다
