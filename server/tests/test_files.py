import hashlib
import uuid

from conftest import last_link
from test_auth import h, signup

from app import db, files


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


def put_note(c, token, guid, hashes, expected=0, title="첨부"):
    content = {"type": "doc", "content": [{"type": "image", "attrs": {"hash": x, "mime": "image/png"}} for x in hashes]}
    r = c.put(f"/api/sync/note/{guid}", json={"entity": {"guid": guid, "title": title, "content": content, "active": True}, "expectedUsn": expected}, headers=h(token))
    assert r.status_code == 200 and r.json()["ok"], r.text
    return r.json()["usn"]


def confirmed(c, email):
    s = signup(c, email)
    c.post("/api/auth/confirm", json={"token": last_link(c, "confirm")})
    return s


def test_upload_download_missing(client):
    t = signup(client)["token"]
    data = b"\x89PNG fake image bytes"
    hx = md5(data)
    assert client.post("/api/files/missing", json={"hashes": [hx]}, headers=h(t)).json() == {"missing": [hx]}
    # 해시가 안 맞으면 거절
    bad = client.put(f"/api/files/{md5(b'other')}", content=data, headers={**h(t), "content-type": "image/png"})
    assert bad.status_code == 422
    r = client.put(f"/api/files/{hx}", content=data, headers={**h(t), "content-type": "image/png"})
    assert r.status_code == 200 and r.json()["size"] == len(data)
    # 두 번 올려도 괜찮다
    assert client.put(f"/api/files/{hx}", content=data, headers={**h(t), "content-type": "image/png"}).status_code == 200
    assert client.post("/api/files/missing", json={"hashes": [hx, hx.upper()]}, headers=h(t)).json() == {"missing": []}
    g = client.get(f"/api/files/{hx}", headers=h(t))
    assert g.status_code == 200 and g.content == data
    assert g.headers["content-type"] == "image/png"
    assert "sandbox" in g.headers["content-security-policy"] and g.headers["x-content-type-options"] == "nosniff"
    # 로그인 필요, 형식 검사, 남의 파일은 안 보임
    assert client.get(f"/api/files/{hx}").status_code == 401
    assert client.get("/api/files/nothex", headers=h(t)).status_code == 422
    t2 = signup(client, "b@example.com")["token"]
    assert client.get(f"/api/files/{hx}", headers=h(t2)).status_code == 404


def test_size_limit_and_quota(make_client):
    c = make_client(max_file_mb=1, user_quota_mb=2)
    t = signup(c)["token"]
    big = b"x" * (1024 * 1024 + 1)
    assert c.put(f"/api/files/{md5(big)}", content=big, headers=h(t)).status_code == 413
    one = b"a" * (1024 * 1024 - 10)
    two = b"b" * (1024 * 1024 - 10)
    three = b"c" * 100
    assert c.put(f"/api/files/{md5(one)}", content=one, headers=h(t)).status_code == 200
    assert c.put(f"/api/files/{md5(two)}", content=two, headers=h(t)).status_code == 200
    assert c.put(f"/api/files/{md5(three)}", content=three, headers=h(t)).status_code == 507


def test_expunge_removes_unreferenced_files(client):
    s = signup(client)
    t, uid = s["token"], s["user"]["id"]
    a, b = b"first file", b"shared by two notes"
    for d in (a, b):
        assert client.put(f"/api/files/{md5(d)}", content=d, headers=h(t)).status_code == 200
    n1, n2 = str(uuid.uuid4()), str(uuid.uuid4())
    put_note(client, t, n1, [md5(a), md5(b)])
    put_note(client, t, n2, [md5(b)])
    # 올린 지 얼마 안 된 파일은 보호되므로 시각을 과거로 돌린다
    settings = client.app.state.settings
    conn = db.connect(settings.database)
    conn.execute("update files set created_at = 0")
    assert client.delete(f"/api/sync/note/{n1}", headers=h(t)).status_code == 200
    assert client.get(f"/api/files/{md5(a)}", headers=h(t)).status_code == 404
    assert not files.blob_path(settings, uid, md5(a)).exists()
    assert client.get(f"/api/files/{md5(b)}", headers=h(t)).status_code == 200  # 다른 노트에 남아 있음
    # 어느 노트에도 없는 파일 정리
    orphan = b"never used"
    client.put(f"/api/files/{md5(orphan)}", content=orphan, headers=h(t))
    assert files.gc_user(conn, settings, uid) == 0  # 막 올린 것은 남긴다
    conn.execute("update files set created_at = 0")
    assert files.gc_user(conn, settings, uid) == 1
    conn.close()


def test_shared_and_public_files(client):
    owner = signup(client, "owner@example.com")
    ot = owner["token"]
    oid = owner["user"]["id"]
    guest = confirmed(client, "guest@example.com")["token"]
    stranger = confirmed(client, "x@example.com")["token"]
    pic, other = b"picture in note", b"not in note"
    for d in (pic, other):
        client.put(f"/api/files/{md5(d)}", content=d, headers=h(ot))
    g = str(uuid.uuid4())
    put_note(client, ot, g, [md5(pic)])
    base = f"/api/notes/{oid}/{g}/files"

    assert client.get(f"{base}/{md5(pic)}", headers=h(stranger)).status_code == 403
    client.put(f"/api/notes/{oid}/{g}/share/people", json={"email": "guest@example.com", "permission": "read"}, headers=h(ot))
    assert client.get(f"{base}/{md5(pic)}", headers=h(guest)).content == pic
    assert client.get(f"{base}/{md5(other)}", headers=h(guest)).status_code == 404  # 노트에 없는 파일
    new = b"added by guest"
    assert client.put(f"{base}/{md5(new)}", content=new, headers=h(guest)).status_code == 403  # 보기 권한
    client.put(f"/api/notes/{oid}/{g}/share/people", json={"email": "guest@example.com", "permission": "modify"}, headers=h(ot))
    assert client.put(f"{base}/{md5(new)}", content=new, headers=h(guest)).status_code == 200
    assert client.get(f"/api/files/{md5(new)}", headers=h(ot)).content == new  # 주인 공간에 저장됨

    tok = client.put(f"/api/notes/{oid}/{g}/share/link", json={"permission": "view"}, headers=h(ot)).json()["token"]
    assert client.get(f"/api/public/{tok}/files/{md5(pic)}").content == pic
    assert client.get(f"/api/public/{tok}/files/{md5(other)}").status_code == 404
    assert client.put(f"/api/public/{tok}/files/{md5(new)}", content=new).status_code == 403
    client.put(f"/api/notes/{oid}/{g}/share/link", json={"permission": "edit"}, headers=h(ot))
    late = b"from link editor"
    assert client.put(f"/api/public/{tok}/files/{md5(late)}", content=late).status_code == 200
    client.put(f"/api/notes/{oid}/{g}/share/link", json={"permission": "none"}, headers=h(ot))
    assert client.get(f"/api/public/{tok}/files/{md5(pic)}").status_code == 404
