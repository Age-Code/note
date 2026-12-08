import uuid

from test_auth import h
from test_files import confirmed
from test_nbshare import put


def test_clip_targets_lists_only_my_notebooks_and_tags(client):
    a = confirmed(client, "a@example.com")
    t = a["token"]
    nb1, nb2, tag = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    put(client, t, "notebook", nb1, {"name": "읽을거리", "stack": "자료", "isDefault": False})
    put(client, t, "notebook", nb2, {"name": "내 노트북", "stack": None, "isDefault": True})
    put(client, t, "tag", tag, {"name": "웹", "parentGuid": None})
    put(client, t, "note", str(uuid.uuid4()), {"notebookGuid": nb2, "title": "노트는 안 나옴", "active": True})
    r = client.get("/api/clip/targets", headers=h(t)).json()
    assert [n["name"] for n in r["notebooks"]] == ["내 노트북", "읽을거리"]
    assert r["notebooks"][0]["isDefault"] is True and r["notebooks"][1]["stack"] == "자료"
    assert r["tags"] == [{"guid": tag, "name": "웹"}]
    # 다른 사람 목록에는 없다, 로그인 없으면 401
    b = confirmed(client, "b@example.com")
    assert client.get("/api/clip/targets", headers=h(b["token"])).json() == {"notebooks": [], "tags": []}
    assert client.get("/api/clip/targets").status_code == 401
