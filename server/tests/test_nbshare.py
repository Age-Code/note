import uuid

from test_auth import h
from test_files import confirmed, md5


def put(c, t, kind, guid, entity, expected=0):
    r = c.put(f"/api/sync/{kind}/{guid}", json={"entity": {"guid": guid, **entity}, "expectedUsn": expected}, headers=h(t))
    assert r.status_code == 200 and r.json()["ok"], r.text
    return r.json()["usn"]


def setup(c):
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    ta, tb, owner = a["token"], b["token"], a["user"]["id"]
    nb, other = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, ta, "notebook", nb, {"name": "여행"})
    put(c, ta, "notebook", other, {"name": "비밀"})
    n1, n2, n3 = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    put(c, ta, "note", n1, {"notebookGuid": nb, "title": "일정", "content": {"type": "doc"}, "contentText": "제주 3박", "active": True, "updated": 2})
    put(c, ta, "note", n2, {"notebookGuid": nb, "title": "버린 것", "active": False, "updated": 3})
    put(c, ta, "note", n3, {"notebookGuid": other, "title": "다른 노트", "active": True, "updated": 1})
    return ta, tb, owner, nb, other, n1, n2, n3


def test_notebook_share_flow(client):
    c = client
    ta, tb, owner, nb, other, n1, n2, n3 = setup(c)
    base = f"/api/notebooks/{owner}/{nb}"
    # 공유 전에는 못 연다
    assert c.get(base, headers=h(tb)).status_code == 403
    assert c.get(f"/api/notes/{owner}/{n1}", headers=h(tb)).status_code == 403
    # 보기 권한으로 초대
    assert c.put(f"{base}/share/people", json={"email": "B@example.com ", "permission": "read"}, headers=h(ta)).status_code == 200
    assert c.put(f"{base}/share/people", json={"email": "a@example.com", "permission": "read"}, headers=h(ta)).status_code == 422
    info = c.get(f"{base}/share", headers=h(ta)).json()
    assert info["role"] == "owner" and info["name"] == "여행" and info["people"] == [{"email": "b@example.com", "permission": "read"}]
    assert c.get("/api/shares/mine-notebooks", headers=h(ta)).json() == [nb]
    lst = c.get("/api/shares/notebooks-with-me", headers=h(tb)).json()
    assert lst == [{"owner": owner, "ownerEmail": "a@example.com", "guid": nb, "permission": "read", "name": "여행"}]
    got = c.get(base, headers=h(tb)).json()
    assert got["permission"] == "read" and [n["guid"] for n in got["notes"]] == [n1]  # 휴지통 노트는 빠진다
    # 노트북 안 노트는 보기만, 다른 노트북 노트는 못 연다
    r = c.get(f"/api/notes/{owner}/{n1}", headers=h(tb)).json()
    assert r["permission"] == "read" and r["note"]["title"] == "일정"
    save = {"patch": {"title": "바꿈"}, "expectedUsn": r["note"]["usn"]}
    assert c.put(f"/api/notes/{owner}/{n1}", json=save, headers=h(tb)).status_code == 403
    assert c.get(f"/api/notes/{owner}/{n3}", headers=h(tb)).status_code == 403
    assert c.get(f"/api/notebooks/{owner}/{other}", headers=h(tb)).status_code == 403
    # 보기 권한은 새 노트·공유 설정 불가
    assert c.post(f"{base}/notes", json={"guid": str(uuid.uuid4())}, headers=h(tb)).status_code == 403
    assert c.get(f"{base}/share", headers=h(tb)).status_code == 403
    # 편집 권한: 고치기 + 새 노트
    c.put(f"{base}/share/people", json={"email": "b@example.com", "permission": "modify"}, headers=h(ta))
    assert c.put(f"/api/notes/{owner}/{n1}", json=save, headers=h(tb)).json()["ok"] is True
    new = str(uuid.uuid4())
    r = c.post(f"{base}/notes", json={"guid": new, "title": " 새 메모 "}, headers=h(tb))
    assert r.status_code == 200, r.text
    assert c.post(f"{base}/notes", json={"guid": new}, headers=h(tb)).status_code == 409
    # 새 노트는 주인 계정에 생기고 동기화로 받는다
    chunk = c.get("/api/sync/chunk?afterUsn=0", headers=h(ta)).json()
    mine = {i["entity"]["guid"]: i["entity"] for i in chunk["items"]}
    assert mine[new]["title"] == "새 메모" and mine[new]["notebookGuid"] == nb and mine[new]["attributes"]["lastEditedBy"] == "b@example.com"
    assert mine[n1]["title"] == "바꿈"
    # 노트 공유가 더 크면 그 권한 (노트북은 modify, 노트는 full)
    c.put(f"/api/notes/{owner}/{n1}/share/people", json={"email": "b@example.com", "permission": "full"}, headers=h(ta))
    assert c.get(f"/api/notes/{owner}/{n1}", headers=h(tb)).json()["permission"] == "full"
    # full 권한은 다른 사람 초대 가능
    c.put(f"{base}/share/people", json={"email": "b@example.com", "permission": "full"}, headers=h(ta))
    assert c.put(f"{base}/share/people", json={"email": "c@example.com", "permission": "read"}, headers=h(tb)).status_code == 200
    # 받은 사람이 스스로 나가기 → 노트북 권한은 사라지고 노트 공유만 남는다
    assert c.delete(f"{base}/share/people", params={"email": "b@example.com"}, headers=h(tb)).status_code == 200
    assert c.get(base, headers=h(tb)).status_code == 403
    assert c.get(f"/api/notes/{owner}/{new}", headers=h(tb)).status_code == 403
    assert c.get(f"/api/notes/{owner}/{n1}", headers=h(tb)).status_code == 200


def test_unconfirmed_and_expunge(client):
    c = client
    ta, tb, owner, nb, *_rest = setup(c)
    n1 = _rest[2]
    c.put(f"/api/notebooks/{owner}/{nb}/share/people", json={"email": "z@example.com", "permission": "read"}, headers=h(ta))
    # 이메일을 확인하지 않은 사람은 같은 주소여도 못 연다
    from test_auth import signup

    tz = signup(c, "z@example.com")["token"]
    assert c.get(f"/api/notebooks/{owner}/{nb}", headers=h(tz)).status_code == 403
    assert c.get("/api/shares/notebooks-with-me", headers=h(tz)).json() == []
    # 첨부: 공유 노트북 안 노트의 파일은 받을 수 있다
    data = b"img"
    c.put(f"/api/files/{md5(data)}", content=data, headers=h(ta))
    c.put(f"/api/notebooks/{owner}/{nb}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta))
    chunk = {i["entity"]["guid"]: i for i in c.get("/api/sync/chunk?afterUsn=0", headers=h(ta)).json()["items"]}
    n1_usn = chunk[n1]["entity"]["usn"]
    content = {"type": "doc", "content": [{"type": "image", "attrs": {"hash": md5(data)}}]}
    put(c, ta, "note", n1, {"notebookGuid": nb, "title": "일정", "content": content, "active": True}, expected=n1_usn)
    assert c.get(f"/api/notes/{owner}/{n1}/files/{md5(data)}", headers=h(tb)).content == data
    # 노트북을 영구 삭제하면 공유도 지워진다
    assert c.delete(f"/api/sync/notebook/{nb}", headers=h(ta)).status_code == 200
    assert c.get("/api/shares/notebooks-with-me", headers=h(tb)).json() == []
    assert c.get("/api/shares/mine-notebooks", headers=h(ta)).json() == []
