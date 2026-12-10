import hashlib
import uuid

from test_auth import h
from test_files import confirmed
from test_nbshare import put


def doc(text):
    return {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": text}]}]}


def note(nb, title, text, **kw):
    return {"notebookGuid": nb, "title": title, "content": doc(text), "contentText": text, "contentLength": len(text), "active": True, **kw}


def test_versions_recorded_listed_and_pruned(make_client):
    c = make_client(version_minutes=0, version_keep=3)
    a = confirmed(c, "a@example.com")
    t, owner = a["token"], a["user"]["id"]
    nb, g = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, t, "notebook", nb, {"name": "기본"})
    usn = put(c, t, "note", g, {"notebookGuid": nb, "title": "", "active": True})  # 빈 새 노트는 남기지 않는다
    usn = put(c, t, "note", g, note(nb, "계획", "첫 줄"), usn)
    usn = put(c, t, "note", g, note(nb, "계획", "둘째 줄"), usn)
    base = f"/api/notes/{owner}/{g}/versions"
    lst = c.get(base, headers=h(t)).json()
    assert [v["title"] for v in lst] == ["계획"]
    v = c.get(f"{base}/{lst[0]['id']}", headers=h(t)).json()
    assert v["content"] == doc("첫 줄") and v["contentText"] == "첫 줄"
    # 제목·본문이 그대로면(태그, 휴지통 등) 남기지 않는다
    usn = put(c, t, "note", g, note(nb, "계획", "둘째 줄", tagGuids=["x"]), usn)
    assert len(c.get(base, headers=h(t)).json()) == 1
    for i in range(4):
        usn = put(c, t, "note", g, note(nb, "계획", f"{i}번"), usn)
    lst = c.get(base, headers=h(t)).json()
    assert len(lst) == 3  # version_keep
    # 남의 노트 기록은 못 본다, 없는 버전은 404
    b = confirmed(c, "b@example.com")
    assert c.get(base, headers=h(b["token"])).status_code == 403
    assert c.get(f"{base}/999999", headers=h(t)).status_code == 404
    # 공유받으면 볼 수 있고, 받은 사람이 고쳐도 기록이 남는다
    old_id = lst[0]["id"]
    c.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "modify"}, headers=h(t))
    # 공유 전 기록(주인이 쓰고 지운 내용)은 받은 사람에게 보이지 않는다
    assert c.get(base, headers=h(b["token"])).json() == []
    assert c.get(f"{base}/{old_id}", headers=h(b["token"])).status_code == 404
    cur = c.get(f"/api/notes/{owner}/{g}", headers=h(b["token"])).json()["note"]
    r = c.put(f"/api/notes/{owner}/{g}", json={"patch": {"title": "B가 고침"}, "expectedUsn": cur["usn"]}, headers=h(b["token"]))
    assert r.json()["ok"]
    assert c.get(base, headers=h(t)).json()[0]["title"] == "계획"
    # 공유 뒤에 남은 버전은 받은 사람도 본다 (권한을 바꿔도 공유받은 때는 그대로)
    c.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(t))
    seen = c.get(base, headers=h(b["token"])).json()
    assert len(seen) == 1 and seen[0]["title"] == "계획"
    assert len(c.get(base, headers=h(t)).json()) == 3
    # 영구 삭제하면 기록도 사라진다
    assert c.delete(f"/api/sync/note/{g}", headers=h(t)).status_code == 200
    assert c.get(base, headers=h(t)).status_code == 403


def test_interval_and_files_kept(make_client):
    c = make_client(version_minutes=10)
    a = confirmed(c, "a@example.com")
    t, owner = a["token"], a["user"]["id"]
    nb, g = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, t, "notebook", nb, {"name": "기본"})
    data = b"old picture"
    hx = hashlib.md5(data).hexdigest()
    assert c.put(f"/api/files/{hx}", content=data, headers=h(t)).status_code == 200
    pic = {"type": "doc", "content": [{"type": "image", "attrs": {"hash": hx}}]}
    usn = put(c, t, "note", g, {"notebookGuid": nb, "title": "그림", "content": pic, "resources": [{"hash": hx}], "active": True})
    usn = put(c, t, "note", g, note(nb, "그림", "그림 지움"), usn)
    usn = put(c, t, "note", g, note(nb, "그림", "또 고침"), usn)  # 10분 안이라 하나만
    base = f"/api/notes/{owner}/{g}/versions"
    assert len(c.get(base, headers=h(t)).json()) == 1
    # 이전 버전이 가리키는 첨부는 정리하지 않는다
    from app import db as appdb, files

    s = c.app.state.settings
    conn = appdb.connect(s.database)
    assert files.gc_user(conn, s, owner, grace_ms=-1) == 0
    assert c.get(f"/api/files/{hx}", headers=h(t)).content == data


def test_notebook_share_hides_earlier_versions(make_client):
    c = make_client(version_minutes=0)
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    t, owner = a["token"], a["user"]["id"]
    nb, g = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, t, "notebook", nb, {"name": "함께"})
    usn = put(c, t, "note", g, note(nb, "비밀 초안", "지운 내용"))
    usn = put(c, t, "note", g, note(nb, "공개본", "보여 줄 내용"), usn)
    base = f"/api/notes/{owner}/{g}/versions"
    assert len(c.get(base, headers=h(t)).json()) == 1
    c.put(f"/api/notebooks/{owner}/{nb}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(t))
    assert c.get(base, headers=h(b["token"])).json() == []
    put(c, t, "note", g, note(nb, "공개본 2", "더 고침"), usn)
    assert [v["title"] for v in c.get(base, headers=h(b["token"])).json()] == ["공개본"]
