import hashlib
import uuid

from app import diarylinks
from test_auth import h, signup
from test_files import confirmed


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


def put(c, t, entity, expected=0):
    r = c.put(f"/api/sync/{'tag' if 'parentGuid' in entity else 'note'}/{entity['guid']}", json={"entity": entity, "expectedUsn": expected}, headers=h(t))
    assert r.status_code == 200 and r.json()["ok"], r.text
    return r.json()["usn"]


def diary_note(guid, when, img=None, **extra):
    content = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "바다"}]}]}
    if img:
        content["content"].append({"type": "image", "attrs": {"hash": img, "mime": "image/png"}})
    return {"guid": guid, "title": "", "content": content, "active": True, "tagGuids": extra.pop("tags", []),
            "diary": {"occurredAt": when, "placeName": "포항", "lat": 36.0, "lng": 129.3, "people": ["아내"], **extra}}


def test_links_flow(client):
    diarylinks.wrong_password.reset()
    t = signup(client)["token"]
    other = signup(client, "b@example.com")["token"]
    img, secret_img = b"\x89PNG one", b"\x89PNG secret"
    for data in (img, secret_img):
        assert client.put(f"/api/files/{md5(data)}", content=data, headers={**h(t), "content-type": "image/png"}).status_code == 200
    tag = str(uuid.uuid4())
    put(client, t, {"guid": tag, "name": "여행", "parentGuid": None})
    a, b, plain, hidden = (str(uuid.uuid4()) for _ in range(4))
    put(client, t, diary_note(a, 2000, md5(img), tags=[tag]))
    put(client, t, diary_note(b, 1000))
    put(client, t, {"guid": plain, "title": "보통 노트", "content": {}, "active": True})
    put(client, t, diary_note(hidden, 3000, md5(secret_img)))

    # 일기만, 내 것만
    assert client.post("/api/diary/links", json={"guids": [plain]}, headers=h(t)).status_code == 422
    assert client.post("/api/diary/links", json={"guids": [a]}, headers=h(other)).status_code == 422
    r = client.post("/api/diary/links", json={"title": "제주 여행", "guids": [a, b, plain]}, headers=h(t))
    assert r.json()["count"] == 2
    token = r.json()["token"]

    # 로그인 없이 열기: 날짜순, 태그 이름, 좌표
    got = client.post(f"/api/public/diary/{token}", json={}).json()
    assert got["title"] == "제주 여행" and got["key"] == ""
    assert [e["guid"] for e in got["entries"]] == [b, a]
    assert got["entries"][1]["tags"] == ["여행"] and got["entries"][1]["diary"]["lat"] == 36.0
    # 사진: 링크에 든 일기의 것만
    assert client.get(f"/api/public/diary/{token}/files/{md5(img)}").content == img
    assert client.get(f"/api/public/diary/{token}/files/{md5(secret_img)}").status_code == 404

    # 비밀번호 + 위치 숨기기
    r = client.post("/api/diary/links", json={"guids": [a], "password": "바다2026", "hideLocation": True}, headers=h(t))
    pt = r.json()["token"]
    assert client.post(f"/api/public/diary/{pt}", json={}).status_code == 401
    assert client.post(f"/api/public/diary/{pt}", json={"password": "틀림"}).status_code == 401
    ok = client.post(f"/api/public/diary/{pt}", json={"password": "바다2026"}).json()
    assert "lat" not in ok["entries"][0]["diary"] and ok["entries"][0]["diary"]["placeName"] == "포항"
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}").status_code == 403
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}", params={"k": "0" * 32}).status_code == 403
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}", params={"k": ok["key"]}).content == img

    # 목록·휴지통·끄기
    links = client.get("/api/diary/links", headers=h(t)).json()["links"]
    assert {l["token"] for l in links} == {token, pt} and next(l for l in links if l["token"] == pt)["password"] is True
    assert client.get("/api/diary/links", headers=h(other)).json()["links"] == []
    assert client.delete(f"/api/diary/links/{token}", headers=h(other)).status_code == 404
    trashed = diary_note(a, 2000, md5(img))
    trashed["active"] = False
    put(client, t, trashed, expected=_usn(client, t, a))
    assert [e["guid"] for e in client.post(f"/api/public/diary/{token}", json={}).json()["entries"]] == [b]
    assert client.post(f"/api/public/diary/{pt}", json={"password": "바다2026"}).status_code == 404
    assert client.delete(f"/api/diary/links/{token}", headers=h(t)).json() == {"ok": True}
    assert client.post(f"/api/public/diary/{token}", json={}).status_code == 404


def _usn(client, t, guid):
    items = client.get("/api/sync/chunk", params={"afterUsn": 0, "maxEntries": 500}, headers=h(t)).json()["items"]
    return next(i["entity"]["usn"] for i in items if i["entity"]["guid"] == guid)


def test_password_attempts_limited(client):
    diarylinks.wrong_password.reset()
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 1))
    tok = client.post("/api/diary/links", json={"guids": [g], "password": "pw"}, headers=h(t)).json()["token"]
    for _ in range(20):
        assert client.post(f"/api/public/diary/{tok}", json={"password": "x"}).status_code == 401
    assert client.post(f"/api/public/diary/{tok}", json={"password": "pw"}).status_code == 429


def test_expired_link(client, monkeypatch):
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 1))
    tok = client.post("/api/diary/links", json={"guids": [g], "expiresDays": 1}, headers=h(t)).json()["token"]
    assert client.post(f"/api/public/diary/{tok}", json={}).status_code == 200
    real = diarylinks.now_ms
    monkeypatch.setattr(diarylinks, "now_ms", lambda: real() + 2 * 86400_000)
    assert client.post(f"/api/public/diary/{tok}", json={}).status_code == 404


def test_shared_note_shows_diary_without_coords(client):
    """나와 공유된 일기·노트 링크에는 일기 칸(날짜·장소·날씨·사람)만, 좌표·사진 위치는 빼고 보낸다"""
    a = confirmed(client, "a@example.com")
    t, uid = a["token"], a["user"]["id"]
    tb = confirmed(client, "b@example.com")["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 5000, photos={"h": {"lat": 1.0, "lng": 2.0}}, weather={"code": 0, "tempC": 5}))
    assert client.put(f"/api/notes/{uid}/{g}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(t)).status_code == 200
    want = {"occurredAt": 5000, "placeName": "포항", "people": ["아내"], "weather": {"code": 0, "tempC": 5}}
    assert client.get(f"/api/notes/{uid}/{g}", headers=h(tb)).json()["note"]["diary"] == want
    token = client.put(f"/api/notes/{uid}/{g}/share/link", json={"permission": "view"}, headers=h(t)).json()["token"]
    assert client.get(f"/api/public/{token}").json()["note"]["diary"] == want
    # 보통 노트엔 일기 칸이 없다
    p = str(uuid.uuid4())
    put(client, t, {"guid": p, "title": "보통", "content": {}, "active": True})
    tok2 = client.put(f"/api/notes/{uid}/{p}/share/link", json={"permission": "view"}, headers=h(t)).json()["token"]
    assert "diary" not in client.get(f"/api/public/{tok2}").json()["note"]
