import importlib.util
import json
import sqlite3
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app import cli
from app.config import load

MSG = "/api/rooms/alpha/messages"
TASKS = "/api/rooms/alpha/tasks"


def say(c, text, **kw):
    return c.post(MSG, json={"content": text, **kw})


def unread(c):
    return [m["content"] for r in c.get("/api/inbox").json()["rooms"] for m in r["unread_messages"]]


def test_auth(pair):
    muse, _ = pair
    bare = TestClient(muse.app)
    assert bare.get("/api/health").json() == {"app": "office", "ok": True}
    for h in ({}, {"Authorization": "Bearer nope"}, {"Authorization": "Basic " + "m" * 64}, {"Authorization": "Bearer "}):
        assert bare.get("/api/inbox", headers=h).status_code == 401
    assert bare.post(MSG, content="{broken").status_code == 401
    assert bare.get("/docs").status_code == 401
    assert muse.get("/openapi.json").status_code == 404


def test_author_comes_from_token(pair):
    muse, pickle = pair
    assert say(pickle, "x", author="muse").status_code == 403
    assert say(pickle, "x", author="user").status_code == 403
    assert say(muse, "x", author="pickle").status_code == 403
    assert say(muse, "아빠 글", author="user").status_code == 201
    m = pickle.get(MSG).json()["messages"][0]
    assert (m["author"], m["via"], m["role"]) == ("user", "muse", "owner")


def test_bad_bodies(pair):
    muse, _ = pair
    r = muse.post(MSG, json={"text": "hi"})
    assert r.status_code == 400 and "content" in r.json()["detail"]
    assert say(muse, "  ").status_code == 400
    assert muse.post(MSG, content="{broken").status_code == 400
    assert say(muse, "x", attachments=[{"name": "a", "url": "http://x/a"}]).status_code == 400
    assert muse.post(MSG, content=b"x" * 300_000).status_code == 413
    r = muse.post("/api/rooms", json={"room_id": "b", "room_name": "B", "participants": ["muse", "claude", "pickle"]})
    assert r.status_code == 400 and "muse, pickle" in r.json()["detail"]


def test_rooms(pair):
    muse, pickle = pair
    assert pickle.post("/api/rooms", json={"room_id": "b", "room_name": "B"}).status_code == 403
    assert muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "B"}).status_code == 409
    assert muse.post("/api/rooms", json={"room_id": "solo", "room_name": "S", "participants": ["muse"]}).status_code == 201
    assert [r["room_id"] for r in muse.get("/api/rooms").json()["rooms"]] == ["alpha", "solo"]
    assert [r["room_id"] for r in pickle.get("/api/rooms").json()["rooms"]] == ["alpha"]
    assert pickle.get("/api/rooms/solo/messages").status_code == 404


def test_inbox_and_ack_are_per_agent(pair):
    muse, pickle = pair
    first = say(muse, "질문", author="user").json()["message_id"]
    say(pickle, "답")
    assert unread(muse) == ["질문", "답"] and unread(pickle) == ["질문"]
    assert pickle.post("/api/messages/ack", json={"message_ids": [first], "agent": "muse"}).status_code == 403
    r = pickle.post("/api/messages/ack", json={"message_ids": [first, "m-9999", "junk"]}).json()
    assert r["acked"] == [first] and r["unknown"] == ["m-9999", "junk"]
    inbox = pickle.get("/api/inbox").json()
    assert inbox["rooms"] == [] and inbox["has_work"] is False
    assert unread(muse) == ["질문", "답"]


def test_cursor(pair):
    muse, _ = pair
    for i in range(5):
        say(muse, str(i), author="user")
    a = muse.get(MSG, params={"limit": 2}).json()
    assert [m["content"] for m in a["messages"]] == ["0", "1"] and a["has_more"]
    b = muse.get(MSG, params={"after": a["next_after"]}).json()
    assert [m["content"] for m in b["messages"]] == ["2", "3", "4"] and not b["has_more"]
    c = muse.get(MSG, params={"after": b["next_after"]}).json()
    assert c["messages"] == [] and c["next_after"] == b["next_after"]
    assert muse.get(MSG, params={"after": "2026-12-15"}).status_code == 400


def test_idempotency(pair):
    muse, pickle = pair
    a, b = say(muse, "한 번", idempotency_key="k"), say(muse, "한 번", idempotency_key="k")
    assert a.status_code == b.status_code == 201 and a.json() == b.json()
    assert say(muse, "다른 글", idempotency_key="k").status_code == 409
    assert say(pickle, "피클 글", idempotency_key="k").status_code == 201
    assert len(muse.get(MSG).json()["messages"]) == 2


def test_ai_ping_pong_stops_until_person_speaks(make):
    muse, pickle = make(ai_turn_limit=3)
    muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "A"})
    assert [say(c, "응").status_code for c in (muse, pickle, muse, pickle)] == [201, 201, 201, 429]
    assert pickle.get("/api/inbox").json()["rooms"][0]["can_reply"] is False
    assert pickle.post(TASKS, json={"title": "t"}).status_code == 429
    assert say(muse, "계속해", author="user").status_code == 201
    assert say(pickle, "네").status_code == 201


def test_task_result_gets_through_turn_limit_but_not_forever(make):
    muse, pickle = make(ai_turn_limit=2)
    muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "A"})
    t = muse.post(TASKS, json={"title": "t", "assignee": "pickle", "author": "user"}).json()["task_id"]
    pickle.post(f"/api/tasks/{t}/claim", json={})
    assert [say(pickle, "x", task_id=t).status_code for _ in range(5)] == [201] * 4 + [429]
    assert say(pickle, "x").status_code == 429


def test_hourly_limit_covers_relayed_messages(make):
    muse, pickle = make(hourly_limit=3)
    muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "A"})
    assert [say(muse, "x", author="user").status_code for _ in range(4)] == [201, 201, 201, 429]
    assert say(pickle, "x").status_code == 201


def test_task_round_trip(pair):
    muse, pickle = pair
    t = muse.post(TASKS, json={"title": "정리", "assignee": "pickle", "author": "user"}).json()["task_id"]
    assert muse.get("/api/inbox").json()["has_work"] is False
    assert pickle.get("/api/inbox").json()["rooms"][0]["pending_tasks"][0]["task_id"] == t
    assert muse.post(f"/api/tasks/{t}/claim", json={}).status_code == 403
    assert pickle.post(f"/api/tasks/{t}/claim", json={"agent": "muse"}).status_code == 403
    assert pickle.post(f"/api/tasks/{t}/complete", json={}).status_code == 403
    assert pickle.post(f"/api/tasks/{t}/claim", json={"agent": "pickle", "run_id": "r1"}).json()["status"] == "in_progress"
    assert pickle.post(f"/api/tasks/{t}/claim", json={"run_id": "r1"}).status_code == 200
    assert pickle.post(f"/api/tasks/{t}/claim", json={"run_id": "r2"}).status_code == 409
    r = muse.post(f"/api/tasks/{t}/claim", json={})
    assert r.status_code == 409 and r.json()["claimed_by"] == "pickle"
    assert pickle.get("/api/inbox").json()["rooms"][0]["in_progress_tasks"][0]["task_id"] == t
    m = say(pickle, "결과", task_id=t).json()["message_id"]
    assert pickle.post(f"/api/tasks/{t}/complete", json={"message_id": "m-9999"}).status_code == 400
    for _ in range(2):
        assert pickle.post(f"/api/tasks/{t}/complete", json={"result_summary": "끝", "message_id": m}).json()["status"] == "done"
    done = muse.get(TASKS).json()["tasks"][0]
    assert (done["status"], done["result_summary"], done["message_id"]) == ("done", "끝", m)


def test_stalled_task_wakes_its_owner_only(make):
    muse, pickle = make(task_stale_minutes=0)
    muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "A"})
    t = muse.post(TASKS, json={"title": "t", "assignee": "pickle", "author": "user"}).json()["task_id"]
    pickle.post(f"/api/tasks/{t}/claim", json={})
    assert pickle.get("/api/inbox").json()["has_work"] is True
    assert muse.get("/api/inbox").json()["has_work"] is False
    pickle.post(f"/api/tasks/{t}/complete", json={})
    assert pickle.get("/api/inbox").json()["has_work"] is False


def test_fresh_claim_does_not_wake_again(pair):
    muse, pickle = pair
    t = muse.post(TASKS, json={"title": "t", "author": "user"}).json()["task_id"]
    pickle.post(f"/api/tasks/{t}/claim", json={})
    inbox = pickle.get("/api/inbox").json()
    assert inbox["rooms"][0]["in_progress_tasks"] and inbox["has_work"] is False


def test_room_without_pickle_is_closed_to_pickle(pair):
    muse, pickle = pair
    muse.post("/api/rooms", json={"room_id": "solo", "room_name": "S", "participants": ["muse"]})
    m = muse.post("/api/rooms/solo/messages", json={"content": "혼자", "author": "user"}).json()["message_id"]
    t = muse.post("/api/rooms/solo/tasks", json={"title": "t", "author": "user"}).json()["task_id"]
    assert pickle.post(f"/api/tasks/{t}/claim", json={}).status_code == 404
    assert pickle.post("/api/messages/ack", json={"message_ids": [m]}).json() == {"ok": True, "acked": [], "unknown": [m]}
    assert say(pickle, "x", task_id=t).status_code == 404
    assert say(muse, "x", task_id=t).status_code == 400  # 다른 방의 작업


def test_needs_review_resumes_with_same_agent(pair):
    muse, pickle = pair
    t = muse.post(TASKS, json={"title": "문구", "assignee": "", "author": "user"}).json()["task_id"]
    pickle.post(f"/api/tasks/{t}/claim", json={})
    assert pickle.post(f"/api/tasks/{t}/status", json={"status": "needs_review"}).status_code == 400
    pickle.post(f"/api/tasks/{t}/needs-review", json={"question": "A/B?", "options": ["A", "B"]})
    assert muse.get("/api/inbox").json()["rooms"][0]["needs_review_tasks"][0]["options"] == ["A", "B"]
    assert pickle.post(f"/api/tasks/{t}/review-answer", json={"answer": "A"}).status_code == 403
    assert muse.post(f"/api/tasks/{t}/review-answer", json={"answer": "A"}).json()["status"] == "pending"
    assert muse.post(f"/api/tasks/{t}/review-answer", json={"answer": "B"}).status_code == 409
    back = pickle.get("/api/inbox").json()["rooms"][0]["pending_tasks"][0]
    assert back["review_answer"]["answer"] == "A" and back["assignee"] == "pickle"
    assert pickle.post(f"/api/tasks/{t}/claim", json={}).status_code == 200


def test_failed_task_needs_person_to_retry(pair):
    muse, pickle = pair
    t = muse.post(TASKS, json={"title": "t", "author": "user"}).json()["task_id"]
    pickle.post(f"/api/tasks/{t}/claim", json={})
    assert pickle.post(f"/api/tasks/{t}/status", json={"status": "failed", "reason": "안 열림"}).status_code == 200
    assert pickle.post(f"/api/tasks/{t}/status", json={"status": "pending"}).status_code == 409
    assert muse.post(f"/api/tasks/{t}/status", json={"status": "done", "author": "user"}).status_code == 409
    assert muse.post(f"/api/tasks/{t}/status", json={"status": "pending", "author": "user"}).status_code == 200
    assert pickle.post(f"/api/tasks/{t}/claim", json={}).status_code == 200


def test_config_refuses_weak_tokens():
    good = {"MUSE_API_TOKEN": "a" * 64, "PICKLE_API_TOKEN": "b" * 64}
    assert load(good).ai_turn_limit == 6
    for bad in ({}, {**good, "MUSE_API_TOKEN": "short"}, {**good, "MUSE_API_TOKEN": "b" * 64}):
        with pytest.raises(SystemExit):
            load(bad)


def test_backup(pair, tmp_path, monkeypatch):
    say(pair[0], "보관")
    monkeypatch.setenv("OFFICE_DB", str(tmp_path / "office.db"))
    assert cli.main(["backup", str(tmp_path / "copy.db")]) == 0
    assert sqlite3.connect(tmp_path / "copy.db").execute("SELECT content FROM messages").fetchone() == ("보관",)


def test_check_script_summary(pair):
    spec = importlib.util.spec_from_file_location("check", Path(__file__).parents[1] / "client/check.py")
    check = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(check)
    muse, pickle = pair
    assert check.summarize(pickle.get("/api/inbox").json()) is None
    say(muse, "안녕", author="user")
    assert "안녕" in json.dumps(check.summarize(pickle.get("/api/inbox").json()), ensure_ascii=False)
