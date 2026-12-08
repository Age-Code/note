import uuid
from datetime import datetime
from zoneinfo import ZoneInfo

from test_auth import h, signup
from test_nbshare import put

SEOUL = ZoneInfo("Asia/Seoul")


def ms(*a):
    return int(datetime(*a, tzinfo=SEOUL).timestamp() * 1000)


def unfold(text):
    return text.replace("\r\n ", "")


def test_feed_flow(client):
    c = client
    a = signup(c, "a@example.com")
    t = a["token"]
    assert c.get("/api/calendar/feed", headers=h(t)).json()["enabled"] is False
    assert c.put("/api/calendar/feed", json={"tz": "Asia/Seoul; drop"}, headers=h(t)).status_code == 422
    f = c.put("/api/calendar/feed", json={"tz": "Asia/Seoul"}, headers=h(t)).json()
    assert f["url"] is None  # 공개 주소가 없으면 화면이 만든다
    assert f["enabled"] and len(f["token"]) == 48 and f["tz"] == "Asia/Seoul" and f["tasks"] and f["reminders"]
    # 설정만 바꾸면 주소는 그대로, reset이면 새 주소
    same = c.put("/api/calendar/feed", json={"tz": "Asia/Seoul", "tasks": False}, headers=h(t)).json()
    assert same["token"] == f["token"] and same["tasks"] is False
    new = c.put("/api/calendar/feed", json={"tz": "Asia/Seoul", "reset": True}, headers=h(t)).json()
    assert new["token"] != f["token"]
    assert c.get(f"/api/calendar/{f['token']}.ics").status_code == 404
    r = c.get(f"/api/calendar/{new['token']}.ics")
    assert r.status_code == 200 and r.headers["content-type"].startswith("text/calendar")
    assert r.text.startswith("BEGIN:VCALENDAR\r\n") and r.text.endswith("END:VCALENDAR\r\n")
    # 끄면 주소가 끊긴다
    assert c.delete("/api/calendar/feed", headers=h(t)).json()["enabled"] is False
    assert c.get(f"/api/calendar/{new['token']}.ics").status_code == 404
    assert c.get("/api/calendar/feed").status_code == 401


def test_feed_contents(client):
    c = client
    a = signup(c, "a@example.com")
    t = a["token"]
    ev, allday, task, done, nb, note, old = (str(uuid.uuid4()) for _ in range(7))
    put(c, t, "event", ev, {"title": "회의, 2층; 대회의실", "description": "안건\n1. 예산", "location": "본사", "start": ms(2026, 12, 9, 10), "end": ms(2026, 12, 9, 11), "allDay": False, "repeat": {"freq": "weekly", "interval": 2}, "reminders": []})
    put(c, t, "event", allday, {"title": "제주 여행", "start": ms(2026, 12, 20), "end": ms(2026, 12, 23), "allDay": True, "repeat": None, "reminders": []})
    put(c, t, "event", old, {"title": "옛날 일정", "start": ms(2020, 1, 1, 9), "end": ms(2020, 1, 1, 10), "allDay": False, "repeat": None})
    put(c, t, "task", task, {"title": "보고서 내기", "due": ms(2026, 12, 10), "dueAllDay": True, "completed": None})
    put(c, t, "task", done, {"title": "끝난 작업", "due": ms(2026, 12, 10), "dueAllDay": True, "completed": 1})
    put(c, t, "notebook", nb, {"name": "기본"})
    put(c, t, "note", note, {"notebookGuid": nb, "title": "전화하기", "active": True, "contentText": "엄마", "attributes": {"reminderTime": ms(2026, 12, 11, 18, 30)}})
    tok = c.put("/api/calendar/feed", json={"tz": "Asia/Seoul"}, headers=h(t)).json()["token"]
    body = c.get(f"/api/calendar/{tok}.ics").text
    assert all(len(line.encode()) <= 75 for line in body.split("\r\n"))
    text = unfold(body)
    assert f"UID:event-{ev}@note" in text
    assert "SUMMARY:회의\\, 2층\\; 대회의실" in text and "DESCRIPTION:안건\\n1. 예산" in text and "LOCATION:본사" in text
    assert "DTSTART:20261209T010000Z" in text and "DTEND:20261209T020000Z" in text  # 서울 10시 = UTC 1시
    assert "RRULE:FREQ=WEEKLY;INTERVAL=2" in text
    # 종일 일정은 그 시간대의 날짜로, 끝은 마지막 날 다음 날
    assert "DTSTART;VALUE=DATE:20261220" in text and "DTEND;VALUE=DATE:20261223" in text
    assert "옛날 일정" not in text
    assert "SUMMARY:☐ 보고서 내기" in text and "DTSTART;VALUE=DATE:20261210" in text and "끝난 작업" not in text
    assert "SUMMARY:🔔 전화하기" in text and "DTSTART:20261211T093000Z" in text
    # 작업·리마인더 빼기
    tok = c.put("/api/calendar/feed", json={"tz": "Asia/Seoul", "tasks": False, "reminders": False}, headers=h(t)).json()["token"]
    text = unfold(c.get(f"/api/calendar/{tok}.ics").text)
    assert "보고서" not in text and "전화하기" not in text and "제주 여행" in text
    # 남의 구독 주소로 내 것이 보이지 않는다
    b = signup(c, "b@example.com")
    tb = c.put("/api/calendar/feed", json={"tz": "UTC"}, headers=h(b["token"])).json()["token"]
    assert "제주 여행" not in c.get(f"/api/calendar/{tb}.ics").text


def test_feed_public_url(make_client):
    c = make_client(public_url="https://note.example.com")
    t = signup(c, "a@example.com")["token"]
    f = c.put("/api/calendar/feed", json={"tz": "UTC"}, headers=h(t)).json()
    assert f["url"] == f"https://note.example.com/api/calendar/{f['token']}.ics"
