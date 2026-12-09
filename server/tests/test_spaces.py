import uuid

from test_auth import h
from test_comments import mails
from test_files import confirmed
from test_nbshare import put


def test_space_flow(client):
    c = client
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    z = confirmed(c, "z@example.com")
    ta, tb, tz, owner = a["token"], b["token"], z["token"], a["user"]["id"]
    nb, g, other_nb, other = (str(uuid.uuid4()) for _ in range(4))
    put(c, ta, "notebook", nb, {"name": "팀 문서"})
    put(c, ta, "note", g, {"notebookGuid": nb, "title": "회의록", "content": {"type": "doc"}, "contentText": "주간 회의", "active": True, "updated": 5})
    put(c, ta, "notebook", other_nb, {"name": "개인"})
    put(c, ta, "note", other, {"notebookGuid": other_nb, "title": "일기", "content": {"type": "doc"}, "contentText": "비밀", "active": True})

    assert c.post("/api/spaces", json={"name": "  "}, headers=h(ta)).status_code == 422
    sp = c.post("/api/spaces", json={"name": "디자인 팀", "description": "함께 쓰는 곳"}, headers=h(ta)).json()
    sid = sp["id"]
    assert sp["role"] == "owner" and sp["members"] == 1
    # 멤버가 아니면 못 본다
    assert c.get(f"/api/spaces/{sid}", headers=h(tb)).status_code == 403
    assert c.get("/api/spaces", headers=h(tb)).json() == []
    # 노트북 넣기 전에는 멤버도 노트를 못 연다
    assert c.put(f"/api/spaces/{sid}/members", json={"email": "B@example.com", "role": "modify"}, headers=h(ta)).status_code == 200
    assert c.get(f"/api/notes/{owner}/{g}", headers=h(tb)).status_code == 403
    assert c.post(f"/api/spaces/{sid}/notebooks", json={"owner": owner, "guid": nb}, headers=h(ta)).status_code == 200
    d = c.get(f"/api/spaces/{sid}", headers=h(tb)).json()
    assert d["role"] == "modify" and [m["email"] for m in d["members"]] == ["a@example.com", "b@example.com"]
    assert d["notebooks"][0]["name"] == "팀 문서" and d["notebooks"][0]["notes"] == 1 and not d["notebooks"][0]["mine"]
    assert [n["title"] for n in d["recent"]] == ["회의록"]
    # 멤버는 스페이스 노트북의 노트를 열고 고칠 수 있다 (노트북 목록도)
    assert c.get(f"/api/notes/{owner}/{g}", headers=h(tb)).status_code == 200
    assert c.get(f"/api/notebooks/{owner}/{nb}", headers=h(tb)).json()["permission"] == "modify"
    # 스페이스에 없는 노트북은 여전히 막힘, 남의 노트북은 못 넣음
    assert c.get(f"/api/notes/{owner}/{other}", headers=h(tb)).status_code == 403
    assert c.post(f"/api/spaces/{sid}/notebooks", json={"owner": owner, "guid": other_nb}, headers=h(tb)).status_code == 403
    # @멘션 후보에 멤버가 들어간다
    people = c.get(f"/api/notes/{owner}/{g}/people", headers=h(ta)).json()
    assert {"email": "b@example.com", "role": "modify"} in people
    # 고정: 스페이스 노트만
    assert c.post(f"/api/spaces/{sid}/pins", json={"owner": owner, "guid": other}, headers=h(tb)).status_code == 422
    assert c.post(f"/api/spaces/{sid}/pins", json={"owner": owner, "guid": g}, headers=h(tb)).status_code == 200
    assert [p["title"] for p in c.get(f"/api/spaces/{sid}", headers=h(tb)).json()["pins"]] == ["회의록"]
    # modify는 이름을 못 바꾸고 남을 초대 못 함
    assert c.patch(f"/api/spaces/{sid}", json={"name": "x"}, headers=h(tb)).status_code == 403
    assert c.put(f"/api/spaces/{sid}/members", json={"email": "z@example.com", "role": "read"}, headers=h(tb)).status_code == 403
    assert c.patch(f"/api/spaces/{sid}", json={"description": "새 설명"}, headers=h(ta)).status_code == 200
    # 읽기 멤버
    assert c.put(f"/api/spaces/{sid}/members", json={"email": "z@example.com", "role": "read"}, headers=h(ta)).status_code == 200
    assert c.get(f"/api/notebooks/{owner}/{nb}", headers=h(tz)).json()["permission"] == "read"
    assert c.post(f"/api/spaces/{sid}/pins", json={"owner": owner, "guid": g}, headers=h(tz)).status_code == 403
    # 스스로 나가기
    assert c.delete(f"/api/spaces/{sid}/members", params={"email": "z@example.com"}, headers=h(tz)).status_code == 200
    assert c.get(f"/api/notes/{owner}/{g}", headers=h(tz)).status_code == 403
    # 노트북을 빼면 멤버는 더 못 본다
    assert c.delete(f"/api/spaces/{sid}/notebooks", params={"owner": owner, "guid": nb}, headers=h(ta)).status_code == 200
    assert c.get(f"/api/notes/{owner}/{g}", headers=h(tb)).status_code == 403
    assert c.get(f"/api/spaces/{sid}", headers=h(tb)).json()["pins"] == []
    # 지우기는 주인만
    assert c.delete(f"/api/spaces/{sid}", headers=h(tb)).status_code == 403
    assert c.delete(f"/api/spaces/{sid}", headers=h(ta)).status_code == 200
    assert c.get("/api/spaces", headers=h(ta)).json() == []
    assert mails(c) is not None


def test_space_member_contributes_own_notebook(client):
    c = client
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    ta, tb = a["token"], b["token"]
    sid = c.post("/api/spaces", json={"name": "공동"}, headers=h(ta)).json()["id"]
    c.put(f"/api/spaces/{sid}/members", json={"email": "b@example.com", "role": "modify"}, headers=h(ta))
    nb, g = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, tb, "notebook", nb, {"name": "B 자료"})
    put(c, tb, "note", g, {"notebookGuid": nb, "title": "자료", "content": {"type": "doc"}, "contentText": "x", "active": True})
    assert c.post(f"/api/spaces/{sid}/notebooks", json={"owner": b["user"]["id"], "guid": nb}, headers=h(tb)).status_code == 200
    # 스페이스 주인은 full
    assert c.get(f"/api/notebooks/{b['user']['id']}/{nb}", headers=h(ta)).json()["permission"] == "full"
    # 노트북 주인은 직접 뺄 수 있다
    assert c.delete(f"/api/spaces/{sid}/notebooks", params={"owner": b["user"]["id"], "guid": nb}, headers=h(tb)).status_code == 200
