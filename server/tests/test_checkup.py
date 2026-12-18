"""전체 점검(2026-12-10)에서 고친 것: NaN 값, 잘못된 본문의 500, 미리 압축한 화면 파일, 색인, 동기화 응답 이어 붙이기"""
import gzip
import json
import sqlite3
import uuid

from test_auth import h, signup

from app import db


def _note(guid, **kw):
    return {"guid": guid, "title": "t", "content": {"type": "doc", "content": []}, "active": True, **kw}


def test_nan_is_rejected_and_sync_keeps_working(client):
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    raw = json.dumps({"entity": _note(g), "expectedUsn": 0})[:-1].replace('"active": true', '"active": true, "x": NaN') + "}"
    r = client.put(f"/api/sync/note/{g}", content=raw, headers={**h(t), "content-type": "application/json"})
    assert r.status_code == 422
    # 예전에는 저장된 뒤 그 계정의 동기화 받기가 모두 500이 됐다
    assert client.put(f"/api/sync/note/{g}", json={"entity": _note(g), "expectedUsn": 0}, headers=h(t)).status_code == 200
    assert client.get("/api/sync/chunk?afterUsn=0", headers=h(t)).status_code == 200


def test_link_editor_cannot_store_nan(client):
    s = signup(client)
    t, uid = s["token"], s["user"]["id"]
    g = str(uuid.uuid4())
    client.put(f"/api/sync/note/{g}", json={"entity": _note(g), "expectedUsn": 0}, headers=h(t))
    token = client.put(f"/api/notes/{uid}/{g}/share/link", json={"permission": "edit"}, headers=h(t)).json()["token"]
    usn = client.get(f"/api/public/{token}").json()["note"]["usn"]
    raw = '{"patch": {"content": {"type": "doc", "n": NaN}}, "expectedUsn": %d}' % usn
    assert client.put(f"/api/public/{token}", content=raw, headers={"content-type": "application/json"}).status_code == 422
    assert client.get("/api/sync/chunk?afterUsn=0", headers=h(t)).status_code == 200


def test_bad_body_is_422_with_headers_and_no_echo(client):
    for raw in ['{"email": NaN, "password": "x"}', '{"email": 1e999, "password": "x"}']:
        r = client.post("/api/auth/login", content=raw, headers={"content-type": "application/json"})
        assert r.status_code == 422 and r.headers["x-content-type-options"] == "nosniff"
    secret = "y" * 5000
    r = client.post("/api/auth/login", json={"email": 1, "password": secret})
    assert r.status_code == 422 and secret not in r.text  # 보낸 값을 되돌려 주지 않는다


def test_precompressed_static(tmp_path, make_client):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html>")
    (web / "assets" / "a.js").write_text("console.log(1)")
    (web / "assets" / "a.js.br").write_bytes(b"BR")
    (web / "assets" / "a.js.gz").write_bytes(gzip.compress(b"console.log(1)"))
    c = make_client(static_dir=web)
    with c.stream("GET", "/assets/a.js", headers={"accept-encoding": "gzip, br"}) as br:  # 내용은 풀지 않고 머리글만
        assert br.headers["content-encoding"] == "br" and br.headers["vary"] == "accept-encoding" and br.headers["content-type"].startswith("text/javascript")
    gz = c.get("/assets/a.js", headers={"accept-encoding": "gzip"})
    assert gz.headers["content-encoding"] == "gzip" and gz.text == "console.log(1)"
    plain = c.get("/assets/a.js", headers={"accept-encoding": "identity"})
    assert "content-encoding" not in plain.headers and plain.text == "console.log(1)"


def test_static_conditional_head_and_missing_asset(tmp_path, make_client):
    web = tmp_path / "web"
    (web / "assets").mkdir(parents=True)
    (web / "index.html").write_text("<!doctype html><title>note</title>")
    (web / "assets" / "a.js").write_text("console.log(1)")
    c = make_client(static_dir=web)
    first = c.get("/", headers={"accept-encoding": "identity"})
    etag = first.headers["etag"]
    # 같은 판이면 본문 없이 304 (W/ 약한 표시·여러 값도 알아본다), 다르면 200
    for inm in (etag, f"W/{etag}", f'"x", {etag}', "*"):
        r = c.get("/", headers={"if-none-match": inm, "accept-encoding": "identity"})
        assert r.status_code == 304 and r.content == b"" and r.headers["etag"] == etag and r.headers["cache-control"] == "no-cache"
        assert "content-security-policy" in r.headers
    assert c.get("/", headers={"if-none-match": '"other"'}).status_code == 200
    # HEAD도 받는다 (상태 확인 도구·링크 미리보기)
    h = c.head("/assets/a.js")
    assert h.status_code == 200 and h.content == b"" and h.headers["cache-control"].startswith("public, max-age=31536000")
    # 없는 해시 파일은 index.html이 아니라 404 (새 배포 뒤 열려 있던 탭이 HTML을 JS로 받지 않게)
    gone = c.get("/assets/old-123.js")
    assert gone.status_code == 404 and "text/html" not in gone.headers["content-type"] and gone.headers["cache-control"] == "no-store"
    # 화면 주소·공유 링크는 그대로 index.html
    for path in ("/", "/?share=abc", "/notes/x", "/assetsx"):
        r = c.get(path)
        assert r.status_code == 200 and r.headers["content-type"].startswith("text/html"), path


def test_hot_queries_use_indexes(client, tmp_path):
    signup(client)
    c = sqlite3.connect(tmp_path / "note.db")
    plan = lambda sql: " ".join(r[3] for r in c.execute("explain query plan " + sql, ("u", "nb")))
    assert "sync_entities_note_nb" in plan("select guid from sync_entities where user_id = ? and kind = 'note' and json_extract(data, '$.notebookGuid') = ?")
    plan1 = lambda sql: " ".join(r[3] for r in c.execute("explain query plan " + sql, ("x",)))
    assert "sync_entities_task_assignee" in plan1("select 1 from sync_entities where kind = 'task' and lower(json_extract(data, '$.assignee.email')) = ?")


def test_chunk_entities_carry_usn(client):
    t = signup(client)["token"]
    gs = [str(uuid.uuid4()) for _ in range(3)]
    for g in gs:
        client.put(f"/api/sync/note/{g}", json={"entity": _note(g, title='따옴표 "}" \\ 😀'), "expectedUsn": 0}, headers=h(t))
    client.delete(f"/api/sync/note/{gs[0]}", headers=h(t))
    body = client.get("/api/sync/chunk?afterUsn=0", headers=h(t)).json()
    assert [e["entity"]["guid"] for e in body["items"]] == gs[1:]
    assert all(e["entity"]["dirty"] is False and isinstance(e["entity"]["usn"], int) for e in body["items"])
    assert body["items"][0]["entity"]["title"] == '따옴표 "}" \\ 😀'
    assert body["expunged"] == [{"kind": "note", "guid": gs[0], "usn": 4}] and body["chunkHighUSN"] == 4


def test_dumps_rejects_nan():
    import math
    import pytest
    with pytest.raises(ValueError):
        db.dumps({"a": math.nan})


def test_old_nan_rows_fixed_on_upgrade(tmp_path):
    """예전 판이 받아 둔 NaN·Infinity를 서버가 켜질 때 한 번 고친다(그 계정 동기화가 다시 되도록)."""
    import json as _json
    import sqlite3

    from app import db as _db

    p = tmp_path / "note.db"
    _db.init(p)
    con = sqlite3.connect(p)
    con.execute("insert into users (id, email, password_hash, created_at) values ('u1', 'n@example.com', 'x', 0)")
    con.execute("insert into sync_accounts (user_id, update_count) values ('u1', 5)")
    bad = '{"guid":"g1","title":"NaN 이야기","width":NaN,"list":[1,Infinity,-Infinity],"active":true}'
    word = '{"guid":"g2","title":"NaN Infinity 낱말만","active":true}'
    con.execute("insert into sync_entities (user_id, kind, guid, usn, data) values ('u1', 'note', 'g1', 3, ?)", (bad,))
    con.execute("insert into sync_entities (user_id, kind, guid, usn, data) values ('u1', 'note', 'g2', 4, ?)", (word,))
    con.execute("pragma user_version = 20")
    con.commit()
    con.close()
    _db.init(p)
    con = sqlite3.connect(p)
    d1, u1 = con.execute("select data, usn from sync_entities where guid = 'g1'").fetchone()
    d2, u2 = con.execute("select data, usn from sync_entities where guid = 'g2'").fetchone()
    assert _json.loads(d1, parse_constant=lambda x: (_ for _ in ()).throw(ValueError(x))) == {
        "guid": "g1", "title": "NaN 이야기", "width": None, "list": [1, None, None], "active": True
    }
    assert u1 == 6 and con.execute("select update_count from sync_accounts where user_id = 'u1'").fetchone()[0] == 6
    assert d2 == word and u2 == 4  # 글 속 낱말은 그대로
    assert con.execute("pragma user_version").fetchone()[0] == _db.SCHEMA_VERSION
