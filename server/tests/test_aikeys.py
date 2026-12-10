"""계정별 AI 키: 암호화 저장, 키가 밖으로 나가지 않음, 본인 다시 확인, 메일 알림,
다른 계정·공유 노트 편집자·링크 방문자가 남의 키를 쓰지 못함, 한도·멈춤·요청 빈도, 내부 주소(SSRF) 막기."""
import hashlib
import http.server
import json
import sqlite3
import threading
import time
import uuid

import pytest
from test_auth import h, signup
from test_files import confirmed
from test_nbshare import put
from test_twofa import now_code

from app import ai, aikeys, outbound
from app.config import Settings

KEY_A = "sk-ant-api03-AAAAsecretAAAA1111"
KEY_B = "sk-ant-api03-BBBBsecretBBBB2222"


@pytest.fixture(autouse=True)
def _fresh():
    ai.reset_rate()
    for lim in (aikeys.reauth_limit, aikeys.save_limit, aikeys.code_limit):
        lim.reset()


def db(c) -> sqlite3.Connection:
    con = sqlite3.connect(c.app.state.settings.database)
    con.row_factory = sqlite3.Row
    return con


def mails(c):
    if not c.outbox.exists():
        return []
    return [json.loads(x) for x in c.outbox.read_text(encoding="utf-8").strip().splitlines()]


def save(c, t, key=KEY_A, pw="secret123", **kw):
    body = {"provider": "anthropic", "model": "", "key": key, "password": pw, **kw}
    return c.put("/api/ai/account/key", json=body, headers=h(t))


def own_client(make_client, **kw):
    """서버 키 없이(사용자 키만) — 가짜 모델로"""
    return make_client(ai_provider="fake", ai_require_user_key=True, **kw)


def test_save_encrypts_and_never_returns_key(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    assert c.get("/api/ai/status", headers=h(t)).json()["enabled"] is False
    assert c.get("/api/ai/status", headers=h(t)).json()["reason"] == "no_key"
    r = save(c, t)
    assert r.status_code == 200, r.text
    assert KEY_A not in r.text and r.json()["key"]["hint"] == "sk-ant-…1111"
    # DB에는 암호문만
    row = db(c).execute("select * from ai_keys").fetchone()
    assert row["key_enc"].startswith("v1:") and KEY_A not in row["key_enc"] and "AAAAsecret" not in json.dumps(dict(row))
    # 어떤 응답에도 키가 없다
    for url in ("/api/ai/account", "/api/ai/status", "/api/health", "/api/sync/changes?after=0", "/api/semantic/status"):
        body = c.get(url, headers=h(t)).text
        assert KEY_A not in body and "AAAAsecret" not in body, url
    st = c.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is True and st["source"] == "user"
    # 쓸 수 있다
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>예산 회의</p>"}, headers=h(t))
    assert r.status_code == 200, r.text
    # 비밀 값 파일은 DB 밖(데이터 폴더), DB에는 없다
    secret = (c.app.state.settings.database.parent / "ai-secret.key").read_text()
    assert secret not in (c.app.state.settings.database.read_bytes().decode("latin-1"))


def test_ciphertext_bound_to_account(make_client):
    """암호문을 다른 계정 줄로 옮겨도 풀리지 않는다"""
    c = own_client(make_client)
    ta = signup(c, "a@example.com")["token"]
    b = signup(c, "b@example.com")
    save(c, ta)
    con = db(c)
    enc = con.execute("select key_enc from ai_keys").fetchone()[0]
    con.execute(
        "insert into ai_keys (user_id, provider, model, key_enc, key_hint, saved_at) values (?, 'anthropic', 'm', ?, 'x', 1)",
        (b["user"]["id"], enc),
    )
    con.commit()
    st = c.get("/api/ai/status", headers=h(b["token"])).json()
    assert st["enabled"] is False and st["reason"] == "broken"
    assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(b["token"])).status_code == 503
    # 비밀 값이 바뀌면 주인도 못 푼다 → 다시 넣으라고
    s2 = Settings(database=c.app.state.settings.database, secret_key="other-secret")
    uid_a = con.execute("select user_id from ai_keys where key_hint <> 'x'").fetchone()[0]
    assert aikeys.decrypt(c.app.state.settings, uid_a, enc) is not None
    assert aikeys.decrypt(s2, uid_a, enc) is None


def test_other_accounts_never_use_my_key(make_client):
    c = own_client(make_client)
    ta = signup(c, "a@example.com")["token"]
    tb = signup(c, "b@example.com")["token"]
    assert save(c, ta).status_code == 200
    # B는 키가 없으므로 꺼져 있고, 모든 AI 기능이 503
    assert c.get("/api/ai/status", headers=h(tb)).json()["enabled"] is False
    for path, body in (
        ("/api/ai/edit", {"action": "summary", "html": "<p>x</p>"}),
        ("/api/ai/search", {"query": "예산"}),
        ("/api/ai/chat", {"messages": [{"role": "user", "content": "안녕"}]}),
        ("/api/ai/organize", {"guids": [str(uuid.uuid4())]}),
        ("/api/ai/recognize", {"hash": "a" * 32}),
    ):
        r = c.post(path, json=body, headers=h(tb))
        assert r.status_code == 503, (path, r.text)
    # B가 자기 키를 넣으면 각자 자기 것
    assert save(c, tb, KEY_B).status_code == 200
    assert c.get("/api/ai/account", headers=h(ta)).json()["key"]["hint"].endswith("1111")
    assert c.get("/api/ai/account", headers=h(tb)).json()["key"]["hint"].endswith("2222")
    c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(tb))
    calls = db(c).execute("select u.email from ai_calls a join users u on u.id = a.user_id").fetchall()
    assert [r[0] for r in calls] == ["b@example.com"]


def test_provider_gets_only_own_key(make_client, monkeypatch):
    """실제 회사 클라이언트에 넘어가는 키가 요청한 사람 것인지 (가짜 모델 대신 키를 기록하는 클래스로)"""
    c = make_client(ai_require_user_key=True)
    seen = []

    class Spy(ai.Provider):
        def __init__(self, key):
            self.key = key

        def validate(self):
            pass

        def text(self, **kw):
            seen.append(self.key)
            return "<p>ok</p>"

    monkeypatch.setattr(ai, "user_provider", lambda s, kind, model, base, key: Spy(key))
    ta = signup(c, "a@example.com")["token"]
    tb = signup(c, "b@example.com")["token"]
    save(c, ta, KEY_A)
    save(c, tb, KEY_B)
    for t in (ta, tb, ta):
        assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t)).status_code == 200
    assert seen == [KEY_A, KEY_B, KEY_A]


def test_shared_note_editor_and_link_visitor_cannot_use_owner_key(make_client):
    c = own_client(make_client)
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    ta, tb, owner = a["token"], b["token"], a["user"]["id"]
    assert save(c, ta).status_code == 200
    # 주인은 첨부 자동 글자 인식을 켰다
    assert c.put("/api/ai/account/prefs", json={"paused": False, "dailyRequests": 100, "monthlyRequests": 1500, "monthlyTokens": 2000000, "autoOcr": True, "password": "secret123"}, headers=h(ta)).status_code == 200
    g = str(uuid.uuid4())
    put(c, ta, "note", g, {"title": "공유", "content": {"type": "doc"}, "contentText": "회의", "active": True})
    assert c.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "modify"}, headers=h(ta)).status_code == 200
    # 편집자 B가 주인 노트에 사진을 올려도 주인 키로 글자 인식이 돌지 않는다
    png = b"\x89PNG\r\n\x1a\n" + b"x" * 100
    hx = hashlib.md5(png).hexdigest()
    r = c.put(f"/api/notes/{owner}/{g}/files/{hx}", content=png, headers={**h(tb), "content-type": "image/png"})
    assert r.status_code == 200, r.text
    time.sleep(0.3)
    assert db(c).execute("select count(*) from ai_calls").fetchone()[0] == 0
    # B가 AI를 부르면 B 자신의 키(없음)를 본다
    assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>공유 노트 글</p>"}, headers=h(tb)).status_code == 503
    assert c.post("/api/ai/recognize", json={"hash": hx}, headers=h(tb)).status_code == 503
    # 공개 링크 방문자(로그인 없음)는 AI API 자체를 못 부른다
    assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}).status_code == 401
    # 주인이 직접 올리면 자기 키로 돈다
    png2 = png + b"2"
    h2 = hashlib.md5(png2).hexdigest()
    assert c.put(f"/api/files/{h2}", content=png2, headers={**h(ta), "content-type": "image/png"}).status_code == 200
    for _ in range(30):
        if db(c).execute("select count(*) from ai_calls where status = 'ok'").fetchone()[0]:
            break
        time.sleep(0.1)
    rows = db(c).execute("select user_id, feature from ai_calls").fetchall()
    assert [(r[0], r[1]) for r in rows] == [(owner, "auto-ocr")]


def test_api_tokens_cannot_call_ai(make_client):
    """외부 AI 연결(MCP) 토큰으로는 AI 기능(=키 사용)을 부를 수 없다"""
    c = own_client(make_client)
    t = signup(c)["token"]
    save(c, t)
    tok = c.post("/api/tokens", json={"name": "x", "write": False}, headers=h(t)).json()["token"]
    assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(tok)).status_code == 401
    assert c.get("/api/ai/account", headers=h(tok)).status_code == 401


def test_reauth_required_and_mail_notice(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    assert save(c, t, pw="").status_code == 403
    assert save(c, t, pw="wrong!!").status_code == 403
    assert db(c).execute("select count(*) from ai_keys").fetchone()[0] == 0
    assert save(c, t).status_code == 200
    m = [x for x in mails(c) if "AI 설정" in x["subject"]]
    assert len(m) == 1 and "sk-ant-…1111" in m[0]["body"] and KEY_A not in m[0]["body"]
    # 모델만 바꿀 때는 키를 비워도 저장된 키를 그대로
    r = save(c, t, key="", model="claude-sonnet-5-5")
    assert r.status_code == 200 and r.json()["key"]["model"] == "claude-sonnet-5-5" and r.json()["key"]["hint"].endswith("1111")
    # 다른 회사로 바꿀 때는 키 필요
    assert save(c, t, key="", provider="openai").status_code == 422
    # 지우기도 비밀번호
    assert c.post("/api/ai/account/key/delete", json={}, headers=h(t)).status_code == 403
    assert c.post("/api/ai/account/key/delete", json={"password": "secret123"}, headers=h(t)).status_code == 200
    assert c.get("/api/ai/account", headers=h(t)).json()["key"] is None
    assert len([x for x in mails(c) if "AI 설정" in x["subject"]]) == 3
    # 너무 많이 틀리면 잠시 막힘
    for _ in range(10):
        save(c, t, pw="nope!!")
    assert save(c, t).status_code == 429


def test_reauth_needs_2fa_code(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    secret = c.post("/api/auth/2fa/setup", json={"password": "secret123"}, headers=h(t)).json()["secret"]
    assert c.post("/api/auth/2fa/enable", json={"code": now_code(secret)}, headers=h(t)).status_code == 200
    r = save(c, t)
    assert r.status_code == 403 and "2단계" in r.json()["detail"]
    assert save(c, t, code="000000").status_code == 403
    assert save(c, t, code=now_code(secret, 1)).status_code == 200


def test_invalid_key_rejected(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    r = save(c, t, key="sk-ant-bad-key-123456")
    assert r.status_code == 422 and "키를 확인하지 못했습니다" in r.json()["detail"]
    assert save(c, t, key="sk-ant key with space").status_code == 422
    assert db(c).execute("select count(*) from ai_keys").fetchone()[0] == 0


def test_google_only_account_uses_email_code(make_client):
    c = own_client(make_client)
    u = signup(c)
    t = u["token"]
    con = db(c)
    con.execute("update users set password_hash = '!' where id = ?", (u["user"]["id"],))
    con.commit()
    assert c.get("/api/ai/account", headers=h(t)).json()["needs"]["password"] is False
    assert save(c, t, pw="secret123").status_code == 403
    assert c.post("/api/ai/account/email-code", headers=h(t)).status_code == 200
    code = [x for x in mails(c) if "확인 코드" in x["subject"]][-1]["body"].split(": ")[1][:6]
    assert save(c, t, pw="", emailCode="999999" if code != "999999" else "000000").status_code == 403
    assert save(c, t, pw="", emailCode=code).status_code == 200
    # 한 번 쓰면 끝
    assert save(c, t, pw="", emailCode=code).status_code == 403
    # 새 코드도 5번 틀리면 맞는 코드를 넣어도 막힌다 (새 코드를 받아야 함)
    aikeys.reauth_limit.reset()
    c.post("/api/ai/account/email-code", headers=h(t))
    code2 = [x for x in mails(c) if "확인 코드" in x["subject"]][-1]["body"].split(": ")[1][:6]
    wrong = "000000" if code2 != "000000" else "111111"
    for _ in range(aikeys.CODE_TRIES):
        assert c.post("/api/ai/account/key/delete", json={"emailCode": wrong}, headers=h(t)).status_code == 403
    assert c.post("/api/ai/account/key/delete", json={"emailCode": code2}, headers=h(t)).status_code == 403


def test_password_reset_forgets_key(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    save(c, t)
    c.post("/api/auth/reset", json={"email": "a@example.com"})
    tok = [x for x in mails(c) if "?reset=" in x["body"]][-1]["body"].split("?reset=")[1].split()[0]
    assert c.post("/api/auth/reset/confirm", json={"token": tok, "password": "newpass1"}).status_code == 200
    assert db(c).execute("select count(*) from ai_keys").fetchone()[0] == 0


def test_account_delete_cascades(make_client):
    c = own_client(make_client)
    u = signup(c)
    save(c, u["token"])
    con = db(c)
    con.execute("pragma foreign_keys = on")
    con.execute("delete from users where id = ?", (u["user"]["id"],))
    con.commit()
    assert con.execute("select count(*) from ai_keys").fetchone()[0] == 0


def test_caps_pause_and_reauth_to_raise(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    save(c, t)
    edit = lambda: c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))  # noqa: E731
    prefs = {"paused": False, "dailyRequests": 2, "monthlyRequests": 1500, "monthlyTokens": 2000000, "autoOcr": False}
    # 낮추기는 비밀번호 없이
    assert c.put("/api/ai/account/prefs", json=prefs, headers=h(t)).status_code == 200
    assert edit().status_code == 200 and edit().status_code == 200
    r = edit()
    assert r.status_code == 429 and "오늘" in r.json()["detail"]
    # 올리기는 비밀번호 필요 + 메일
    n = len(mails(c))
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0}, headers=h(t)).status_code == 403
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0, "password": "secret123"}, headers=h(t)).status_code == 200
    assert len(mails(c)) == n + 1
    assert edit().status_code == 200
    # 멈춤은 비밀번호 없이, 다시 켜기는 필요
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0, "paused": True}, headers=h(t)).status_code == 200
    assert edit().status_code == 403
    st = c.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is False and st["reason"] == "paused"
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0}, headers=h(t)).status_code == 403
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0, "password": "secret123"}, headers=h(t)).status_code == 200
    # 한 달 요청 수
    assert c.put("/api/ai/account/prefs", json={**prefs, "dailyRequests": 0, "monthlyRequests": 3}, headers=h(t)).status_code == 200
    assert edit().status_code == 429


def test_token_cap_and_usage_page(make_client, monkeypatch):
    c = own_client(make_client)
    t = signup(c)["token"]
    save(c, t)

    def fake_text(self, **kw):
        ai.add_usage(600, 400)
        return "<p>요약</p>"

    monkeypatch.setattr(ai.FakeProvider, "text", fake_text)
    prefs = {"paused": False, "dailyRequests": 0, "monthlyRequests": 0, "monthlyTokens": 2500, "autoOcr": False}
    c.put("/api/ai/account/prefs", json={**prefs, "password": "secret123"}, headers=h(t))
    for _ in range(3):
        assert c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t)).status_code == 200
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))
    assert r.status_code == 429 and "토큰" in r.json()["detail"]
    acc = c.get("/api/ai/account", headers=h(t)).json()
    assert acc["usage"]["today"] == 3 and acc["usage"]["month"] == 3 and acc["usage"]["tokens"] == 3000
    assert acc["recent"][0]["inputTokens"] == 600 and acc["recent"][0]["feature"] == "edit:summary" and acc["recent"][0]["status"] == "ok"


def test_rate_limit_per_minute(make_client):
    c = own_client(make_client, ai_user_rpm=3)
    t = signup(c)["token"]
    save(c, t)
    codes = [c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t)).status_code for _ in range(4)]
    assert codes == [200, 200, 200, 429]


def test_server_key_fallback_and_require(make_client):
    # 서버 키(가짜)가 있고 사용자 키를 강제하지 않으면: 키 없는 계정은 서버 키(이메일 확인 필요)
    c = make_client(ai_provider="fake", auto_confirm=True)
    t = signup(c)["token"]
    st = c.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is True and st["source"] == "server"
    save(c, t)
    assert c.get("/api/ai/status", headers=h(t)).json()["source"] == "user"
    # 자기 키를 쓰면 서버 하루 한도는 세지 않는다
    c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))
    assert c.get("/api/ai/account", headers=h(t)).json()["usage"]["serverToday"] == 0
    # 계정별 키를 끈 서버
    c2 = make_client(ai_provider="fake", ai_user_keys=False)
    t2 = signup(c2, "z@example.com")["token"]
    assert save(c2, t2).status_code == 403


def test_custom_url_ssrf_blocked(make_client):
    c = own_client(make_client)
    t = signup(c)["token"]
    for url in ("http://example.com/v1", "https://127.0.0.1/v1", "https://10.0.0.5/v1", "https://169.254.169.254/latest", "https://[::1]/v1", "https://localhost/v1", "file:///etc/passwd", "https://user:pw@example.com/v1"):
        r = save(c, t, provider="custom", model="llama3", baseUrl=url, key="")
        assert r.status_code == 422, (url, r.text)
    with pytest.raises(outbound.Blocked):
        outbound.check_url("https://192.168.0.20/v1")
    # 관리자 허용 목록이면 내부 주소·http도 된다
    assert outbound.check_url("http://127.0.0.1:11434/v1", "127.0.0.0/8").ip == "127.0.0.1"
    assert outbound.check_url("http://localhost:11434/v1", "localhost").host == "localhost"


class _FakeOpenAI(http.server.BaseHTTPRequestHandler):
    seen: list = []

    def log_message(self, *a):
        pass

    def _send(self, code, obj, extra=None):
        body = json.dumps(obj).encode()
        self.send_response(code)
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        auth = self.headers.get("Authorization", "")
        if self.path == "/v1/models":
            if auth != "Bearer good-key":
                return self._send(401, {"error": {"message": f"bad key {auth}"}})
            return self._send(200, {"data": [{"id": "m"}]})
        if self.path == "/redir/models":
            return self._send(302, {}, {"Location": "http://169.254.169.254/"})
        self._send(404, {})

    def do_POST(self):
        n = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(n))
        _FakeOpenAI.seen.append((self.path, self.headers.get("Authorization"), body))
        if self.path == "/v1/chat/completions":
            if any(isinstance(m["content"], list) for m in body["messages"]):
                return self._send(400, {"error": {"message": "model does not support images"}})
            return self._send(200, {"choices": [{"message": {"content": "```json\n{\"keywords\": [\"예산\"]}\n```" if "response_format" in body or "JSON" in body["messages"][0]["content"] else "<p>요약</p>"}, "finish_reason": "stop"}], "usage": {"prompt_tokens": 11, "completion_tokens": 7}})
        if self.path == "/v1/embeddings":
            return self._send(200, {"data": [{"index": i, "embedding": [1.0, 0.0]} for i, _ in enumerate(body["input"])], "usage": {"prompt_tokens": 5}})
        self._send(404, {})


@pytest.fixture
def fake_openai():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), _FakeOpenAI)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    _FakeOpenAI.seen = []
    yield f"http://127.0.0.1:{srv.server_address[1]}"
    srv.shutdown()


def test_openai_compatible_end_to_end(make_client, fake_openai):
    """직접 주소(허용 목록의 집 안 서버): 키 확인, 요청 모양, 토큰 기록, 사진 못 읽는 모델 안내, 넘겨주기 안 따라감"""
    c = make_client(ai_require_user_key=True, ai_url_allowlist="127.0.0.1/32", auto_confirm=True)
    t = signup(c)["token"]
    r = save(c, t, provider="custom", model="llama3", baseUrl=fake_openai + "/v1", key="wrong-key")
    assert r.status_code == 422 and "wrong-key" not in r.text
    r = save(c, t, provider="custom", model="llama3", baseUrl=fake_openai + "/v1", key="good-key", embedModel="nomic")
    assert r.status_code == 200, r.text
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>예산 회의</p>"}, headers=h(t))
    assert r.status_code == 200 and "요약" in r.json()["html"]
    path, auth, body = _FakeOpenAI.seen[-1]
    assert path == "/v1/chat/completions" and auth == "Bearer good-key" and body["model"] == "llama3" and body["messages"][0]["role"] == "system"
    acc = c.get("/api/ai/account", headers=h(t)).json()
    assert acc["recent"][0]["inputTokens"] == 11 and acc["recent"][0]["outputTokens"] == 7
    # 의미 검색도 이 주소의 임베딩으로 (내 요금·한도에 셈)
    put(c, t, "note", str(uuid.uuid4()), {"title": "예산", "content": {"type": "doc"}, "contentText": "예산 회의", "active": True})
    r = c.post("/api/semantic/search", json={"query": "예산"}, headers=h(t)).json()
    assert r["mode"] == "embed"
    assert any(x[0] == "/v1/embeddings" and x[1] == "Bearer good-key" for x in _FakeOpenAI.seen)
    assert c.get("/api/ai/account", headers=h(t)).json()["recent"][0]["feature"] == "embed"
    # 사진을 못 읽는 모델
    p = ai.OpenAICompatProvider("custom", base_url=fake_openai + "/v1", api_key="good-key", model="llama3", allowlist="127.0.0.1/32")
    with pytest.raises(ai.AiError) as e:
        p.text(system="s", content=[{"type": "image", "source": {"type": "base64", "media_type": "image/png", "data": "AA=="}}, {"type": "text", "text": "t"}], effort="low")
    assert e.value.status == 415
    with pytest.raises(ai.AiError) as e:
        p.text(system="s", content=[{"type": "document", "source": {"type": "base64", "media_type": "application/pdf", "data": "AA=="}}], effort="low")
    assert e.value.status == 415 and "PDF" in e.value.message
    # 스키마 답은 코드 울타리를 벗겨 JSON으로
    out = p.text(system="s", content=[{"type": "text", "text": "q"}], effort="low", schema={"type": "object"})
    assert json.loads(out) == {"keywords": ["예산"]}
    # 넘겨주기(302)는 따라가지 않는다
    p2 = ai.OpenAICompatProvider("custom", base_url=fake_openai + "/redir", api_key="k", model="m", allowlist="127.0.0.1/32")
    with pytest.raises(ai.AiError) as e:
        p2.validate()
    assert "넘기려" in e.value.message
    # 허용 목록이 없으면 같은 주소도 막힌다
    p3 = ai.OpenAICompatProvider("custom", base_url=fake_openai + "/v1", api_key="good-key", model="llama3")
    with pytest.raises(ai.AiError) as e:
        p3.validate()
    assert "내부 주소" in e.value.message or "https" in e.value.message


def test_redact():
    assert "sk-ant" not in ai.redact("bad key sk-ant-api03-abcdefghijkl here")
    assert "AIza" not in ai.redact("key=AIzaSyA1234567890abcdef")


def test_pdf_page_cap():
    from fastapi import HTTPException

    small = b"%PDF-1.4\n" + b"<< /Type /Pages >>" + b"<< /Type /Page >>" * 3
    assert ai.ocr_content(small, "application/pdf")[0]["type"] == "document"
    big = b"%PDF-1.4\n" + b"<< /Type /Page >>" * (ai.PDF_MAX_PAGES + 1)
    with pytest.raises(HTTPException) as e:
        ai.ocr_content(big, "application/pdf")
    assert e.value.status_code == 413


# ───────────────────────── Gemini 무료(기본 키) ─────────────────────────

FREE_KEY = "AIzaFREEserverKEY0000000000"


def free_client(make_client, **kw):
    return make_client(ai_provider="fake", ai_require_user_key=True, gemini_free_key=FREE_KEY, auto_confirm=True, **kw)


def use_free(c, t, **kw):
    return c.put("/api/ai/account/free", json={"agree": True, **kw}, headers=h(t))


def test_free_off_without_server_key(make_client):
    c = make_client(ai_provider="fake", ai_require_user_key=True, auto_confirm=True)
    t = signup(c)["token"]
    acc = c.get("/api/ai/account", headers=h(t)).json()
    assert acc["free"]["available"] is False
    r = use_free(c, t)
    assert r.status_code == 503 and "NOTE_GEMINI_FREE_KEY" in r.text


def test_free_needs_agreement_and_never_exposes_key(make_client):
    c = free_client(make_client)
    t = signup(c)["token"]
    assert c.get("/api/ai/account", headers=h(t)).json()["free"]["available"] is True
    assert use_free(c, t, agree=False).status_code == 422
    assert c.get("/api/ai/status", headers=h(t)).json()["enabled"] is False
    r = use_free(c, t)
    assert r.status_code == 200, r.text
    assert r.json()["key"]["provider"] == ai.FREE and r.json()["key"]["hint"] == ""
    st = c.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is True and st["source"] == "free" and st["autoOcr"] is False
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>예산 회의</p>"}, headers=h(t))
    assert r.status_code == 200, r.text
    for url in ("/api/ai/account", "/api/ai/status", "/api/health", "/api/sync/changes?after=0"):
        assert FREE_KEY not in c.get(url, headers=h(t)).text, url
    row = db(c).execute("select * from ai_keys").fetchone()
    assert row["key_enc"] == "" and FREE_KEY not in json.dumps(dict(row))
    assert c.get("/api/ai/account", headers=h(t)).json()["recent"][0]["source"] == "free"
    # 그만 쓰기는 확인 없이
    assert c.post("/api/ai/account/key/delete", json={}, headers=h(t)).status_code == 200
    assert c.get("/api/ai/status", headers=h(t)).json()["enabled"] is False


def test_free_replacing_own_key_needs_reauth(make_client):
    c = free_client(make_client)
    t = signup(c)["token"]
    assert save(c, t).status_code == 200
    assert use_free(c, t).status_code == 403
    assert db(c).execute("select provider from ai_keys").fetchone()["provider"] == "anthropic"
    r = use_free(c, t, password="secret123")
    assert r.status_code == 200, r.text
    assert db(c).execute("select provider, key_enc from ai_keys").fetchone()["key_enc"] == ""
    assert any("Gemini 무료" in m.get("body", "") + m.get("text", "") + json.dumps(m, ensure_ascii=False) for m in mails(c))
    # 다시 자기 키로 (같은 확인 절차)
    assert save(c, t).status_code == 200
    assert c.get("/api/ai/status", headers=h(t)).json()["source"] == "user"


def test_free_limits_per_user_and_server(make_client):
    c = free_client(make_client, gemini_free_user_daily=2, gemini_free_daily=3, gemini_free_rpm=0)
    a = signup(c, "a@example.com")["token"]
    b = signup(c, "b@example.com")["token"]
    for t in (a, b):
        assert use_free(c, t).status_code == 200
    edit = lambda t: c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))
    assert edit(a).status_code == 200 and edit(a).status_code == 200
    r = edit(a)
    assert r.status_code == 429 and "2번" in r.text
    assert edit(b).status_code == 200
    r = edit(b)
    assert r.status_code == 429 and "서버 전체" in r.text


def test_free_server_rpm(make_client):
    c = free_client(make_client, gemini_free_rpm=2)
    ts = [signup(c, f"r{i}@example.com")["token"] for i in range(2)]
    for t in ts:
        use_free(c, t)
    edit = lambda t: c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))
    ai._free_hits.clear()
    assert edit(ts[0]).status_code == 200 and edit(ts[1]).status_code == 200
    r = edit(ts[0])
    assert r.status_code == 429 and "1분" in r.text
    ai._free_hits.clear()


def test_free_needs_confirmed_email(make_client):
    c = make_client(ai_provider="fake", ai_require_user_key=True, gemini_free_key=FREE_KEY)
    t = signup(c)["token"]
    assert use_free(c, t).status_code == 200
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>x</p>"}, headers=h(t))
    assert r.status_code == 403 and "이메일" in r.text


def test_free_turns_off_when_server_key_removed(make_client):
    c = free_client(make_client)
    t = signup(c)["token"]
    use_free(c, t)
    object.__setattr__(c.app.state.settings, "gemini_free_key", "")
    st = c.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is False and st["reason"] == "free_off"
