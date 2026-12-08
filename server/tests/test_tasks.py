"""작업·일정 동기화 (2단계): 새 종류는 kinds로 요청한 앱에만 보내고, 예전 DB는 옮겨 쓴다."""
import sqlite3
import uuid

from test_auth import h
from test_files import confirmed
from test_nbshare import put

from app import db


def test_task_event_sync_only_to_new_clients(client):
    a = confirmed(client, "a@example.com")
    t = a["token"]
    nb, task, ev = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    put(client, t, "notebook", nb, {"name": "기본"})
    put(client, t, "task", task, {"title": "우유 사기", "due": 1, "noteGuid": None})
    usn = put(client, t, "event", ev, {"title": "회의", "start": 1, "end": 2})
    # 예전 앱(kinds 없음)은 노트북만 받는다
    old = client.get("/api/sync/chunk?afterUsn=0", headers=h(t)).json()
    assert [i["kind"] for i in old["items"]] == ["notebook"]
    new = client.get("/api/sync/chunk?afterUsn=0&kinds=note,notebook,tag,search,task,event", headers=h(t)).json()
    assert [i["kind"] for i in new["items"]] == ["notebook", "task", "event"]
    assert new["items"][1]["entity"]["title"] == "우유 사기"
    assert new["chunkHighUSN"] == usn
    # 지우기도 같은 규칙
    client.delete(f"/api/sync/task/{task}", headers=h(t))
    old = client.get(f"/api/sync/chunk?afterUsn={usn}", headers=h(t)).json()
    assert old["items"] == [] and old["expunged"] == []
    new = client.get(f"/api/sync/chunk?afterUsn={usn}&kinds=task,event", headers=h(t)).json()
    assert new["expunged"][0]["guid"] == task
    # 모르는 종류는 거부
    assert client.put(f"/api/sync/widget/{task}", json={"entity": {"guid": task}, "expectedUsn": 0}, headers=h(t)).status_code == 422


def test_migrates_old_kind_check(tmp_path):
    path = tmp_path / "old.db"
    old = db.SCHEMA.replace(", 'task', 'event', 'template', 'pref')", ")")
    c = sqlite3.connect(path)
    c.executescript(old)
    c.execute("insert into users (id, email, password_hash, created_at) values ('u', 'u@x', 'x', 0)")
    c.execute("insert into sync_entities values ('u', 'note', 'g', 1, '{}')")
    c.commit()
    try:
        c.execute("insert into sync_entities values ('u', 'task', 't', 2, '{}')")
        raise AssertionError("예전 스키마는 task를 막아야 한다")
    except sqlite3.IntegrityError:
        pass
    c.close()
    db.init(path)
    db.init(path)  # 두 번 불러도 괜찮다
    c = db.connect(path)
    c.execute("insert into sync_entities values ('u', 'task', 't', 2, '{}')")
    c.execute("insert into sync_expunged values ('u', 'event', 'e', 3)")
    assert c.execute("select count(*) from sync_entities").fetchone()[0] == 2
    assert c.execute("pragma user_version").fetchone()[0] == db.SCHEMA_VERSION
    assert c.execute("select count(*) from sqlite_master where name = 'sync_entities_user_usn'").fetchone()[0] == 1
