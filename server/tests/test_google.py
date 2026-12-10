"""Google 로그인: Google 토큰 교환만 가짜로 바꾸고 나머지 흐름(state·쿠키·PKCE·앱 확인·계정 연결)을 그대로 돈다."""
import hashlib
import re
import secrets
from urllib.parse import parse_qs, urlparse

import pytest

from app import google

CID = "test-client.apps.googleusercontent.com"


@pytest.fixture
def fake_google(monkeypatch):
    """claims[code] = id_token 내용. 받은 verifier가 start의 challenge와 맞는지도 확인한다."""
    claims: dict[str, dict] = {}
    seen: dict[str, str] = {}

    def exchange(s, code, verifier, redirect):
        assert redirect.endswith("/api/auth/google/callback")
        seen["verifier"] = verifier
        if code not in claims:
            raise ValueError("Google이 로그인 코드를 받아 주지 않았습니다")
        return {"aud": CID, "iss": "https://accounts.google.com", **claims[code]}

    monkeypatch.setattr(google, "exchange_code", exchange)
    return claims


@pytest.fixture
def gclient(make_client):
    return make_client(google_client_id=CID, google_client_secret="secret", public_url="http://testserver")


def start(client, app: str = ""):
    r = client.get("/api/auth/google/start" + (f"?app={app}" if app else ""), follow_redirects=False)
    assert r.status_code == 302, r.text
    q = parse_qs(urlparse(r.headers["location"]).query)
    assert q["client_id"] == [CID]
    assert q["redirect_uri"] == ["http://testserver/api/auth/google/callback"]
    assert q["code_challenge_method"] == ["S256"]
    return q["state"][0]


def web_login(client, claims, code="c1", **info):
    claims[code] = {"sub": "g-1", "email": "me@gmail.com", "email_verified": True, **info}
    state = start(client)
    r = client.get(f"/api/auth/google/callback?state={state}&code={code}", follow_redirects=False)
    return r


def test_health_and_disabled(client, gclient):
    assert client.get("/api/health").json()["google"] is False
    assert client.get("/api/auth/google/start", follow_redirects=False).status_code == 404
    assert gclient.get("/api/health").json()["google"] is True


def test_web_login_creates_account(gclient, fake_google):
    r = web_login(gclient, fake_google)
    assert r.status_code == 302 and r.headers["location"] == "http://testserver/?google=done"
    s = gclient.post("/api/auth/google/finish").json()
    assert s["user"]["email"] == "me@gmail.com" and s["user"]["emailConfirmed"] is True
    me = gclient.get("/api/auth/me", headers={"authorization": f"Bearer {s['token']}"}).json()
    assert me["email"] == "me@gmail.com"
    # 로그인 코드는 한 번만
    assert gclient.post("/api/auth/google/finish").status_code == 400
    # 같은 Google 계정으로 다시 → 같은 계정
    web_login(gclient, fake_google, code="c2")
    assert gclient.post("/api/auth/google/finish").json()["user"]["id"] == s["user"]["id"]
    # Google로 만든 계정은 비밀번호 로그인이 안 됨
    assert gclient.post("/api/auth/login", json={"email": "me@gmail.com", "password": "!"}).status_code == 401


def test_callback_needs_same_browser(gclient, fake_google, make_client):
    fake_google["c1"] = {"sub": "g-1", "email": "me@gmail.com", "email_verified": True}
    state = start(gclient)
    gclient.cookies.clear()  # 다른 브라우저에서 콜백을 연 것과 같음
    r = gclient.get(f"/api/auth/google/callback?state={state}&code=c1", follow_redirects=False)
    assert r.status_code == 400
    # state는 한 번 쓰면 끝
    r = gclient.get(f"/api/auth/google/callback?state={state}&code=c1", follow_redirects=False)
    assert r.status_code == 400 and "시간이 지났" in r.text


def test_unverified_and_cancel(gclient, fake_google):
    r = web_login(gclient, fake_google, email_verified=False)
    assert "google_error=" in r.headers["location"]
    state = start(gclient)
    r = gclient.get(f"/api/auth/google/callback?state={state}&error=access_denied", follow_redirects=False)
    assert "google_error=" in r.headers["location"]
    assert gclient.post("/api/auth/google/finish").status_code == 400


def test_links_confirmed_account_keeps_password(gclient, fake_google):
    gclient.post("/api/auth/signup", json={"email": "me@gmail.com", "password": "secret123"})
    with __import__("sqlite3").connect(gclient.app.state.settings.database) as db:
        db.execute("update users set email_confirmed_at = 1")
    web_login(gclient, fake_google)
    assert gclient.post("/api/auth/google/finish").status_code == 200
    assert gclient.post("/api/auth/login", json={"email": "me@gmail.com", "password": "secret123"}).status_code == 200


def test_links_unconfirmed_account_drops_password(gclient, fake_google):
    old = gclient.post("/api/auth/signup", json={"email": "Me@Gmail.com", "password": "secret123"}).json()
    web_login(gclient, fake_google)
    s = gclient.post("/api/auth/google/finish").json()
    assert s["user"]["id"] == old["user"]["id"] and s["user"]["emailConfirmed"]
    # 먼저 가입해 둔 사람의 비밀번호·세션은 끊긴다
    assert gclient.post("/api/auth/login", json={"email": "me@gmail.com", "password": "secret123"}).status_code == 401
    assert gclient.get("/api/auth/me", headers={"authorization": f"Bearer {old['token']}"}).status_code == 401


def test_signup_closed(make_client, fake_google):
    c = make_client(google_client_id=CID, google_client_secret="x", public_url="http://testserver", allow_signup=False)
    r = web_login(c, fake_google)
    assert "google_error=" in r.headers["location"]


def test_app_login_with_confirmation(gclient, fake_google):
    secret = secrets.token_urlsafe(32)
    app = hashlib.sha256(secret.encode()).hexdigest()
    # 브라우저가 열리기 전에 물어도 기다림
    assert gclient.post("/api/auth/google/poll", json={"secret": secret}).json() == {"pending": True}
    fake_google["c1"] = {"sub": "g-9", "email": "friend@gmail.com", "email_verified": True}
    state = start(gclient, app)
    gclient.cookies.clear()  # 앱 흐름은 쿠키 없이도 된다(기본 브라우저)
    page = gclient.get(f"/api/auth/google/callback?state={state}&code=c1")
    assert page.status_code == 200 and app[:4].upper() in page.text
    assert "script-src" not in page.headers["content-security-policy"]
    # 확인 전에는 아직 기다림
    assert gclient.post("/api/auth/google/poll", json={"secret": secret}).json() == {"pending": True}
    ticket = re.search(r'name=ticket value="([^"]+)"', page.text).group(1)
    assert gclient.post("/api/auth/google/approve", data={"ticket": "wrong"}).status_code == 400
    assert gclient.post("/api/auth/google/approve", data={"ticket": ticket}).status_code == 200
    s = gclient.post("/api/auth/google/poll", json={"secret": secret}).json()
    assert s["user"]["email"] == "friend@gmail.com" and s["token"]
    # 한 번 받으면 끝
    assert gclient.post("/api/auth/google/poll", json={"secret": secret}).json() == {"pending": True}


def test_app_login_error_reaches_app(gclient, fake_google):
    secret = secrets.token_urlsafe(32)
    app = hashlib.sha256(secret.encode()).hexdigest()
    state = start(gclient, app)
    r = gclient.get(f"/api/auth/google/callback?state={state}&error=access_denied")
    assert r.status_code == 400
    r = gclient.post("/api/auth/google/poll", json={"secret": secret})
    assert r.status_code == 400 and "취소" in r.json()["detail"]


def test_bad_app_param(gclient):
    assert gclient.get("/api/auth/google/start?app=xyz", follow_redirects=False).status_code == 422


def test_links_unconfirmed_account_removes_backdoors(gclient, fake_google):
    """남이 내 이메일로 먼저 가입해 만든 외부 연결 토큰·2단계 인증·공유는 Google로 되찾을 때 모두 끊긴다"""
    from test_security import _left, _mcp_ok, _plant_backdoors

    tok = gclient.post("/api/auth/signup", json={"email": "me@gmail.com", "password": "attacker1"}).json()["token"]
    mcp, uid = _plant_backdoors(gclient, tok)
    web_login(gclient, fake_google)
    s = gclient.post("/api/auth/google/finish").json()
    assert s.get("token") and not s.get("twoFactor")
    assert not _mcp_ok(gclient, mcp)
    left = _left(gclient, uid)
    assert left["sessions"] == 1 and sum(left.values()) == 1, left
