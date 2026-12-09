import uuid

from test_auth import h
from test_comments import mails
from test_files import confirmed
from test_nbshare import put


def test_assign_flow(client):
    c = client
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    z = confirmed(c, "z@example.com")
    ta, tb, tz, owner = a["token"], b["token"], z["token"], a["user"]["id"]
    nb, g, t1, t2 = (str(uuid.uuid4()) for _ in range(4))
    put(c, ta, "notebook", nb, {"name": "일"})
    put(c, ta, "note", g, {"notebookGuid": nb, "title": "출시", "content": {"type": "doc"}, "contentText": "", "active": True})
    put(c, ta, "task", t1, {"title": "디자인 검토", "noteGuid": g, "due": 1000, "dueAllDay": False, "repeat": None, "completed": None, "assignee": {"email": "B@example.com", "name": "비"}})
    put(c, ta, "task", t2, {"title": "매주 보고", "noteGuid": None, "due": 1000, "repeat": {"freq": "weekly", "interval": 1}, "completed": None, "assignee": {"email": "b@example.com"}})
    # 맡겨진 작업 목록 (노트는 볼 권한이 있을 때만)
    lst = c.get("/api/tasks/assigned-to-me", headers=h(tb)).json()
    assert {x["title"] for x in lst} == {"디자인 검토", "매주 보고"}
    assert all(x["ownerEmail"] == "a@example.com" for x in lst)
    assert next(x for x in lst if x["guid"] == t1)["note"] is None
    c.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta))
    lst = c.get("/api/tasks/assigned-to-me", headers=h(tb)).json()
    assert next(x for x in lst if x["guid"] == t1)["note"] == {"guid": g, "title": "출시"}
    assert c.get("/api/tasks/assigned-to-me", headers=h(tz)).json() == []
    # 남은 못 끝냄
    assert c.post(f"/api/tasks/{owner}/{t1}/complete", json={"done": True}, headers=h(tz)).status_code == 403
    r = c.post(f"/api/tasks/{owner}/{t1}/complete", json={"done": True}, headers=h(tb)).json()
    assert r["completed"] is not None
    # 주인 동기화에 반영
    ch = c.get("/api/sync/chunk", params={"afterUsn": 0, "kinds": "task"}, headers=h(ta)).json()
    task = next(i["entity"] for i in ch["items"] if i["entity"]["guid"] == t1)
    assert task["completed"] is not None and task["title"] == "디자인 검토"
    # 반복 작업: 다음 마감으로
    assert c.post(f"/api/tasks/{owner}/{t2}/complete", json={"done": True, "nextDue": 500}, headers=h(tb)).status_code == 422
    r = c.post(f"/api/tasks/{owner}/{t2}/complete", json={"done": True, "nextDue": 1000 + 7 * 86400000}, headers=h(tb)).json()
    assert r["completed"] is None and r["due"] == 1000 + 7 * 86400000
    # 다시 열기
    assert c.post(f"/api/tasks/{owner}/{t1}/complete", json={"done": False}, headers=h(tb)).json()["completed"] is None
    # 알림 메일
    before = len(mails(c))
    assert c.post(f"/api/tasks/{t1}/notify-assignee", headers=h(ta)).json() == {"notified": True, "account": True}
    sent = mails(c)[before:]
    assert sent[0]["to"] == "b@example.com" and "디자인 검토" in sent[0]["subject"]
    assert c.post(f"/api/tasks/{str(uuid.uuid4())}/notify-assignee", headers=h(ta)).status_code == 404
