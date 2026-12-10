"""2차 보안 점검(2026-12-10)에서 고친 것"""
import hashlib
import json
import uuid

from test_auth import h, signup

from app import main


def _note(guid, text=""):
    return {"guid": guid, "title": "t", "content": {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": text or "x"}]}]}, "active": True}


def test_big_body_on_small_route_is_413_before_reading(client):
    big = b'{"email":"a@x.com","password":"' + b"x" * (main.BODY_MAX + 10) + b'"}'
    r = client.post("/api/auth/login", content=big, headers={"content-type": "application/json"})
    assert r.status_code == 413
    assert r.json()["detail"] == main.TOO_LARGE_MSG
    assert r.headers["x-content-type-options"] == "nosniff"


def test_big_body_without_length_is_cut_while_reading(client):
    def chunks():
        yield b'{"email":"a@x.com","password":"'
        for _ in range(40):
            yield b"x" * 100_000
        yield b'"}'

    r = client.post("/api/auth/login", content=chunks(), headers={"content-type": "application/json"})
    assert r.status_code == 413
    assert r.json()["detail"] == main.TOO_LARGE_MSG


def test_lying_content_length_is_still_counted(client):
    # 작은 Content-Length를 내세우고 더 보내도 센다 (서버가 실제로 받은 만큼)
    big = b'{"email":"a@x.com","password":"' + b"x" * (main.BODY_MAX + 10) + b'"}'
    lim = main.BodyLimit(None)
    assert lim.limit_for({"path": "/api/auth/login", "method": "POST", "headers": [(b"content-length", b"10")]}) == main.BODY_MAX
    r = client.post("/api/auth/login", content=iter([big]), headers={"content-type": "application/json"})
    assert r.status_code == 413


def test_signed_in_note_upload_may_be_big(client):
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    r = client.put(f"/api/sync/note/{g}", json={"entity": _note(g, "가" * 1_500_000), "expectedUsn": 0}, headers=h(t))
    assert r.status_code == 200, r.text
    # 로그인 머리글이 없으면 큰 본문을 읽지 않는다
    r = client.put(f"/api/sync/note/{g}", json={"entity": _note(g, "가" * 1_500_000), "expectedUsn": 0})
    assert r.status_code == 413
    # 노트 상한의 두 배를 넘으면 로그인해도 413
    raw = json.dumps({"entity": _note(g, "x" * (main.BODY_MAX_NOTE + 10)), "expectedUsn": 0})
    r = client.put(f"/api/sync/note/{g}", content=raw, headers={**h(t), "content-type": "application/json"})
    assert r.status_code == 413


def test_file_upload_keeps_its_own_limit(client):
    t = signup(client)["token"]
    data = b"y" * (main.BODY_MAX + 100)
    hsh = hashlib.md5(data).hexdigest()
    r = client.put(f"/api/files/{hsh}", content=data, headers={**h(t), "content-type": "application/octet-stream"})
    assert r.status_code in (200, 201, 204), r.text
    assert client.get(f"/api/files/{hsh}", headers=h(t)).content == data


def test_edit_link_save_may_be_big(client):
    s = signup(client)
    t, uid = s["token"], s["user"]["id"]
    g = str(uuid.uuid4())
    client.put(f"/api/sync/note/{g}", json={"entity": _note(g), "expectedUsn": 0}, headers=h(t))
    token = client.put(f"/api/notes/{uid}/{g}/share/link", json={"permission": "edit"}, headers=h(t)).json()["token"]
    usn = client.get(f"/api/public/{token}").json()["note"]["usn"]
    body = {"patch": {"content": _note(g, "나" * 1_000_000)["content"]}, "expectedUsn": usn}
    assert client.put(f"/api/public/{token}", json=body).status_code == 200
