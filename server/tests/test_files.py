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
    files.gc_flush()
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


def test_emptying_trash_cleans_files_once(client, monkeypatch):
    """노트를 여러 개 지워도 첨부 정리(남은 노트를 모두 읽음)는 끝에 한 번만. 그사이 기기가 다시 쓰려는 첨부는 남긴다"""
    s = signup(client)
    t, uid = s["token"], s["user"]["id"]
    blobs = [f"file {i}".encode() for i in range(5)]
    notes = [str(uuid.uuid4()) for _ in blobs]
    for g, d in zip(notes, blobs):
        client.put(f"/api/files/{md5(d)}", content=d, headers=h(t))
        put_note(client, t, g, [md5(d)])
    conn = db.connect(client.app.state.settings.database)
    conn.execute("update files set created_at = 0")
    conn.close()
    calls = []
    real = files.gc_user
    monkeypatch.setattr(files, "gc_user", lambda *a, **k: calls.append(k["only"]) or real(*a, **k))
    for g in notes:
        assert client.delete(f"/api/sync/note/{g}", headers=h(t)).status_code == 200
    assert calls == []
    # 되살릴 노트의 첨부가 서버에 있는지 물으면 지우지 않는다 (물은 뒤 노트가 올라오기 전에 지워지면 그림이 사라진다)
    kept = md5(blobs[0])
    assert client.post("/api/files/missing", json={"hashes": [kept]}, headers=h(t)).json() == {"missing": []}
    files.gc_flush()
    files.gc_flush()
    assert len(calls) == 1
    left = [d for d in blobs if client.get(f"/api/files/{md5(d)}", headers=h(t)).status_code == 200]
    assert left == [blobs[0]]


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


def test_editor_cannot_pull_owner_files_by_md5(client):
    """편집자가 주인의 다른(공유 안 한) 파일 MD5를 본문에 넣어 공유 경로로 받아 가지 못한다. 직접 올린 파일은 넣을 수 있다."""
    owner = signup(client, "owner@example.com")
    ot, oid = owner["token"], owner["user"]["id"]
    confirmed(client, "ed@example.com")
    et = client.post("/api/auth/login", json={"email": "ed@example.com", "password": "secret123"}).json()["token"]
    secret_file, pic = b"owner private file", b"picture in shared note"
    for d in (secret_file, pic):
        client.put(f"/api/files/{md5(d)}", content=d, headers=h(ot))
    put_note(client, ot, str(uuid.uuid4()), [md5(secret_file)], title="비공개")
    g = str(uuid.uuid4())
    usn = put_note(client, ot, g, [md5(pic)])
    client.put(f"/api/notes/{oid}/{g}/share/people", json={"email": "ed@example.com", "permission": "modify"}, headers=h(ot))

    def content(*hs):
        return {"type": "doc", "content": [{"type": "image", "attrs": {"hash": x, "mime": "image/png"}} for x in hs]}

    def save(tok_headers, url, hs, expected):
        return client.put(url, json={"patch": {"content": content(*hs)}, "expectedUsn": expected}, headers=tok_headers)

    # 주인의 비공개 파일 MD5를 넣으면 거부, 노트는 그대로
    r = save(h(et), f"/api/notes/{oid}/{g}", [md5(pic), md5(secret_file)], usn)
    assert r.status_code == 403
    assert client.get(f"/api/notes/{oid}/{g}/files/{md5(secret_file)}", headers=h(et)).status_code == 404
    # 이미 노트에 있던 첨부는 그대로 두거나 옮겨도 된다
    r = save(h(et), f"/api/notes/{oid}/{g}", [md5(pic), md5(pic)], usn)
    assert r.status_code == 200 and r.json()["ok"]
    usn = r.json()["usn"]
    # 내용을 직접 올린 파일은 넣을 수 있다 (내용을 가진 것이 확인됨)
    mine = b"editor's own picture"
    assert client.put(f"/api/notes/{oid}/{g}/files/{md5(mine)}", content=mine, headers=h(et)).status_code == 200
    r = save(h(et), f"/api/notes/{oid}/{g}", [md5(pic), md5(mine)], usn)
    assert r.status_code == 200 and r.json()["ok"]
    usn = r.json()["usn"]
    # 주인은 공유 경로로도 무엇이든 넣을 수 있다
    r = save(h(ot), f"/api/notes/{oid}/{g}", [md5(pic), md5(secret_file)], usn)
    assert r.status_code == 200 and r.json()["ok"]
    usn = r.json()["usn"]

    # 편집 링크 방문자도 같은 규칙
    g2 = str(uuid.uuid4())
    u2 = put_note(client, ot, g2, [md5(pic)])
    tok = client.put(f"/api/notes/{oid}/{g2}/share/link", json={"permission": "edit"}, headers=h(ot)).json()["token"]
    assert save({}, f"/api/public/{tok}", [md5(secret_file)], u2).status_code == 403
    late = b"from link editor"
    assert client.put(f"/api/public/{tok}/files/{md5(late)}", content=late).status_code == 200
    r = save({}, f"/api/public/{tok}", [md5(pic), md5(late)], u2)
    assert r.status_code == 200 and r.json()["ok"]
    # 같은 파일이라도 다른 편집자(u:)가 올린 기록은 링크 방문자에게 쓰이지 않는다
    assert save({}, f"/api/public/{tok}", [md5(mine)], r.json()["usn"]).status_code == 403


def test_editor_can_restore_or_copy_files_already_visible(client):
    """지우고 저장 → 실행 취소로 되살려 저장, 같은 주인의 다른 공유 노트에서 복사해 붙이기는 된다(이미 받을 수 있던 파일)."""
    owner = signup(client, "owner@example.com")
    ot, oid = owner["token"], owner["user"]["id"]
    confirmed(client, "ed@example.com")
    et = client.post("/api/auth/login", json={"email": "ed@example.com", "password": "secret123"}).json()["token"]
    y, z, hidden = b"picture Y", b"picture Z in other shared note", b"never shared"
    for d in (y, z, hidden):
        client.put(f"/api/files/{md5(d)}", content=d, headers=h(ot))
    g1, g2 = str(uuid.uuid4()), str(uuid.uuid4())
    put_note(client, ot, g1, [md5(y)])
    put_note(client, ot, g2, [md5(z)])
    put_note(client, ot, str(uuid.uuid4()), [md5(hidden)])
    for g in (g1, g2):
        client.put(f"/api/notes/{oid}/{g}/share/people", json={"email": "ed@example.com", "permission": "modify"}, headers=h(ot))

    def content(*hs):
        return {"type": "doc", "content": [{"type": "image", "attrs": {"hash": x, "mime": "image/png"}} for x in hs]}

    def save(hs, usn):
        r = client.put(f"/api/notes/{oid}/{g1}", json={"patch": {"content": content(*hs)}, "expectedUsn": usn}, headers=h(et))
        return r

    usn = client.get(f"/api/notes/{oid}/{g1}", headers=h(et)).json()["note"]["usn"]  # 편집기가 노트를 연다
    r = save([], usn)  # Y 지우고 자동 저장
    assert r.status_code == 200 and r.json()["ok"]
    r = save([md5(y)], r.json()["usn"])  # 실행 취소로 되살려 저장
    assert r.status_code == 200 and r.json()["ok"], r.text
    usn = r.json()["usn"]
    # 다른 공유 노트(열어 본 것)의 그림 Z를 복사해 붙이기
    client.get(f"/api/notes/{oid}/{g2}", headers=h(et))
    r = save([md5(y), md5(z)], usn)
    assert r.status_code == 200 and r.json()["ok"], r.text
    # 공유받지 않은 파일은 여전히 안 된다
    assert save([md5(y), md5(z), md5(hidden)], r.json()["usn"]).status_code == 403
