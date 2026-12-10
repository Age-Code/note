"""보안 점검(2026-12-09)에서 고친 것: 보안 머리글, 실제 접속 IP 머리글, 링크 쓰기 횟수, 메일 제목 줄바꿈"""
import hashlib
import json
import uuid

from test_auth import h, signup
from test_files import put_note

from app import auth, deps, main, sharing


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
    assert api.headers["x-content-type-options"] == "nosniff" and api.headers["content-security-policy"] == main.API_CSP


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
    blocked = c.post("/api/auth/login", json={"email": "a@example.com", "password": "secret123"}, headers={"cf-connecting-ip": "203.0.113.9"})
    other = c.post("/api/auth/login", json={"email": "a@example.com", "password": "secret123"}, headers={"cf-connecting-ip": "198.51.100.7"})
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


# ───── 2026-12-10 최종 점검에서 더한 것 ─────


def _h(t):
    return {"authorization": f"Bearer {t}"}


def _plant_backdoors(client, tok):
    """남이 내 이메일로 먼저 가입해(확인 전) 남겨 둘 수 있는 뒷문들"""
    import sqlite3

    from app.twofa import new_secret

    mcp = client.post("/api/tokens", json={"name": "x", "write": True}, headers=_h(tok)).json()["token"]
    uid = client.get("/api/auth/me", headers=_h(tok)).json()["id"]
    with sqlite3.connect(client.app.state.settings.database) as db:
        db.execute("insert into user_totp (user_id, secret, enabled_at, recovery, last_step) values (?, ?, 1, '[]', null)", (uid, new_secret()))
        db.execute("insert into cal_feeds (user_id, token, tz, tasks, reminders, created) values (?, 'feedtok', 'UTC', 1, 1, 1)", (uid,))
        db.execute("insert into mailin_codes (user_id, code, created_at) values (?, 'abcdef0123456789', 1)", (uid,))
        db.execute("insert into notebook_shares (owner_id, notebook_guid, email, permission, created_at) values (?, 'nb', 'attacker2@example.com', 'full', 1)", (uid,))
    return mcp, uid


def _left(client, uid):
    import sqlite3

    with sqlite3.connect(client.app.state.settings.database) as db:
        return {t: db.execute(f"select count(*) from {t} where {'owner_id' if t == 'notebook_shares' else 'user_id'} = ?", (uid,)).fetchone()[0]
                for t in ("api_tokens", "user_totp", "cal_feeds", "mailin_codes", "notebook_shares", "sessions")}


def _mcp_ok(client, mcp):
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}, headers=_h(mcp))
    return r.status_code == 200


def test_reset_of_unconfirmed_account_removes_backdoors(client):
    from conftest import last_link

    tok = client.post("/api/auth/signup", json={"email": "victim@example.com", "password": "attacker1"}).json()["token"]
    mcp, uid = _plant_backdoors(client, tok)
    assert _mcp_ok(client, mcp)
    # 진짜 주인이 비밀번호 재설정 메일로 계정을 되찾는다
    client.post("/api/auth/reset", json={"email": "victim@example.com"})
    r = client.post("/api/auth/reset/confirm", json={"token": last_link(client, "reset"), "password": "owner123"}).json()
    assert r.get("token") and not r.get("twoFactor")  # 남이 켠 2단계 인증에 막히지 않음
    assert not _mcp_ok(client, mcp)
    left = _left(client, uid)
    assert left["sessions"] == 1 and sum(left.values()) == 1, left


def test_reset_of_confirmed_account_keeps_owner_settings(client):
    from conftest import last_link

    tok = client.post("/api/auth/signup", json={"email": "me@example.com", "password": "secret123"}).json()["token"]
    client.post("/api/auth/confirm", json={"token": last_link(client, "confirm")})
    mcp, uid = _plant_backdoors(client, tok)
    client.post("/api/auth/reset", json={"email": "me@example.com"})
    r = client.post("/api/auth/reset/confirm", json={"token": last_link(client, "reset"), "password": "secret234"}).json()
    assert r.get("twoFactor")  # 확인된 계정: 주인이 켠 2단계 인증은 그대로
    left = _left(client, uid)
    assert left["api_tokens"] == 0 and left["user_totp"] == 1 and left["cal_feeds"] == 1


def test_token_creation_sends_notice(client):
    import json

    tok = client.post("/api/auth/signup", json={"email": "me@example.com", "password": "secret123"}).json()["token"]
    client.post("/api/tokens", json={"name": "Claude", "write": False}, headers=_h(tok))
    last = json.loads(client.outbox.read_text(encoding="utf-8").strip().splitlines()[-1])
    assert last["to"] == "me@example.com" and "토큰" in last["subject"]


def test_twofa_guesses_limited_per_account(client):
    """비밀번호를 아는 사람이 표를 계속 새로 받아도 계정마다 15분에 10번만 틀릴 수 있다"""
    import sqlite3

    from app.twofa import new_secret

    tok = client.post("/api/auth/signup", json={"email": "me@example.com", "password": "secret123"}).json()["token"]
    uid = client.get("/api/auth/me", headers=_h(tok)).json()["id"]
    with sqlite3.connect(client.app.state.settings.database) as db:
        db.execute("insert into user_totp (user_id, secret, enabled_at, recovery, last_step) values (?, ?, 1, '[]', null)", (uid, new_secret()))
    codes = []
    for i in range(3):
        t = client.post("/api/auth/login", json={"email": "me@example.com", "password": "secret123"}).json()["ticket"]
        for _ in range(5):
            from app import twofa

            twofa.code_ip.reset()  # IP를 바꿔 가며 시도하는 것과 같음
            codes.append(client.post("/api/auth/login/2fa", json={"ticket": t, "code": "000000"}).status_code)
    assert codes[:10] == [400] * 10 and 429 in codes[10:]


def test_api_docs_hidden_on_https(make_client):
    assert make_client().get("/api/docs").status_code == 200
    c = make_client(public_url="https://note.example.com")
    assert c.get("/api/docs").status_code == 404 and c.get("/api/openapi.json").status_code == 404


def test_live_stream_limit(client):
    from app import live

    tok = client.post("/api/auth/signup", json={"email": "me@example.com", "password": "secret123"}).json()["token"]
    uid = client.get("/api/auth/me", headers=_h(tok)).json()["id"]
    live._open[f"u:{uid}"] = live.PER_KEY
    try:
        assert client.get("/api/sync/events", headers=_h(tok)).status_code == 429
    finally:
        live._open.clear()
