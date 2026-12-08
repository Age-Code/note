"""템플릿·공용 설정 동기화 (3단계): 새 종류는 kinds로 요청한 앱에만, 템플릿에 든 첨부는 정리하지 않는다."""
import sqlite3
import uuid

from test_auth import h, signup
from test_files import md5, put_note
from test_nbshare import put

from app import db


def test_template_and_pref_sync_only_when_asked(client):
    t = signup(client)["token"]
    tpl, pref = str(uuid.uuid4()), "00000000-0000-4000-8000-000000000001"
    put(client, t, "template", tpl, {"name": "회의록", "title": "{{날짜}} 회의", "content": {"type": "doc"}})
    usn = put(client, t, "pref", pref, {"key": "home", "value": {"widgets": []}})
    old = client.get("/api/sync/chunk?afterUsn=0&kinds=note,notebook,tag,search,task,event", headers=h(t)).json()
    assert old["items"] == []
    new = client.get("/api/sync/chunk?afterUsn=0&kinds=note,notebook,tag,search,task,event,template,pref", headers=h(t)).json()
    assert [i["kind"] for i in new["items"]] == ["template", "pref"]
    assert new["items"][0]["entity"]["name"] == "회의록"
    assert new["chunkHighUSN"] == usn
    # 같은 키의 설정을 다른 기기가 처음 올리면(expectedUsn 0) 충돌로 서버본을 받는다
    r = client.put(f"/api/sync/pref/{pref}", json={"entity": {"guid": pref, "key": "home", "value": {}}, "expectedUsn": 0}, headers=h(t))
    assert r.json()["ok"] is False and r.json()["server"]["value"] == {"widgets": []}


def test_files_in_templates_are_kept(client):
    s = signup(client)
    t = s["token"]
    data = b"logo in a template"
    client.put(f"/api/files/{md5(data)}", content=data, headers=h(t))
    note, tpl = str(uuid.uuid4()), str(uuid.uuid4())
    put_note(client, t, note, [md5(data)])
    content = {"type": "doc", "content": [{"type": "image", "attrs": {"hash": md5(data), "mime": "image/png"}}]}
    put(client, t, "template", tpl, {"name": "로고 템플릿", "title": "", "content": content})
    conn = db.connect(client.app.state.settings.database)
    conn.execute("update files set created_at = 0")
    # 노트를 지워도 템플릿이 쓰는 그림은 남는다
    assert client.delete(f"/api/sync/note/{note}", headers=h(t)).status_code == 200
    assert client.get(f"/api/files/{md5(data)}", headers=h(t)).status_code == 200
    conn.close()


def test_migrates_v5_kind_check(tmp_path):
    path = tmp_path / "v5.db"
    old = db.SCHEMA.replace(", 'template', 'pref')", ")")
    c = sqlite3.connect(path)
    c.executescript(old)
    c.execute("insert into users (id, email, password_hash, created_at) values ('u', 'u@x', 'x', 0)")
    c.execute("insert into sync_entities values ('u', 'task', 't', 1, '{}')")
    c.commit()
    try:
        c.execute("insert into sync_entities values ('u', 'template', 'x', 2, '{}')")
        raise AssertionError("v5 스키마는 template을 막아야 한다")
    except sqlite3.IntegrityError:
        pass
    c.close()
    db.init(path)
    c = db.connect(path)
    c.execute("insert into sync_entities values ('u', 'template', 'x', 2, '{}')")
    c.execute("insert into sync_expunged values ('u', 'pref', 'p', 3)")
    assert c.execute("select count(*) from sync_entities").fetchone()[0] == 2
