"""보안 점검(2026-12-09)에서 고친 것: 보안 머리글, 실제 접속 IP 머리글, 링크 쓰기 횟수, 메일 제목 줄바꿈"""
import hashlib
import json
import uuid

from test_auth import h, signup
from test_files import put_note

from app import auth, deps, sharing


def test_security_headers(tmp_path, make_client):
    (tmp_path / "web").mkdir()
    (tmp_path / "web" / "index.html").write_text("<!doctype html><title>note</title>")
    c = make_client(static_dir=tmp_path / "web", public_url="https://note.example.com")
    page = c.get("/")
    csp = page.headers["content-security-policy"]
    assert "script-src 'self'" in csp and "frame-ancestors 'none'" in csp and "unsafe-eval" not in csp
    assert page.headers["x-frame-options"] == "DENY"
    assert page.headers["referrer-policy"] == "no-referrer"
    assert page.headers["x-content-type-options"] == "nosniff"
    assert page.headers["strict-transport-security"].startswith("max-age=")
    api = c.get("/api/health")
    assert api.headers["x-content-type-options"] == "nosniff" and "content-security-policy" not in api.headers


def test_file_download_keeps_its_own_sandbox_csp(client):
    t = signup(client)["token"]
    data = b"<script>alert(1)</script>"
    hsh = hashlib.md5(data).hexdigest()
    client.put(f"/api/files/{hsh}", content=data, headers={**h(t), "content-type": "text/html"})
    r = client.get(f"/api/files/{hsh}", headers=h(t))
    assert r.headers["content-security-policy"].startswith("sandbox")
    assert r.headers["content-disposition"] == "attachment"


def test_client_ip_header(make_client):
    # Cloudflare Tunnel 뒤: 모든 요청이 터널(같은 IP)에서 오므로 CF-Connecting-IP로 사람을 나눈다
    c = make_client(client_ip_header="cf-connecting-ip")
    signup(c)
    for _ in range(10):
        c.post("/api/auth/login", json={"email": "x@example.com", "password": "wrong!!"}, headers={"cf-connecting-ip": "203.0.113.9"})
    blocked = c.post("/api/auth/login", json={"email": "a@example.com", "password": "secret1"}, headers={"cf-connecting-ip": "203.0.113.9"})
    other = c.post("/api/auth/login", json={"email": "a@example.com", "password": "secret1"}, headers={"cf-connecting-ip": "198.51.100.7"})
    assert other.status_code == 200
    # 틀린 횟수는 그 IP에만 쌓이고(IP 한도 30 전이라 아직 로그인됨), 다른 IP에는 영향이 없다
    assert blocked.status_code == 200
    assert len(auth.login_ip.hits["203.0.113.9"]) == 10 and not auth.login_ip.hits.get("198.51.100.7")


def test_public_edit_link_write_limit(client, monkeypatch):
    monkeypatch.setattr(sharing.public_writes, "limit", 3)
    t = signup(client)
    g = str(uuid.uuid4())
    put_note(client, t["token"], g, [])
    tok = client.put(f"/api/notes/{t['user']['id']}/{g}/share/link", json={"permission": "edit"}, headers=h(t["token"])).json()["token"]
    codes = []
    for i in range(4):
        usn = client.get(f"/api/public/{tok}").json()["note"]["usn"]
        codes.append(client.put(f"/api/public/{tok}", json={"patch": {"title": f"t{i}"}, "expectedUsn": usn}).status_code)
    assert codes == [200, 200, 200, 429]
    data = b"x"
    r = client.put(f"/api/public/{tok}/files/{hashlib.md5(data).hexdigest()}", content=data)
    assert r.status_code == 429


def test_mail_subject_newlines(client):
    # 노트 제목은 링크 편집자도 바꿀 수 있다. 줄바꿈이 든 제목이 메일 머리글을 깨지 않게
    from app import mailer
    from app.config import Settings

    out = client.outbox
    mailer.send(Settings(database=out.parent / "x.db", mail_outbox=out), "a@example.com", "[note] 'a\r\nBcc: evil@example.com'에 새 댓글", "본문")
    sent = json.loads(out.read_text(encoding="utf-8").strip().splitlines()[-1])
    assert "\n" not in sent["subject"] and "\r" not in sent["subject"]
