import time

from conftest import last_link
from test_auth import h

from app import twofa


def signup(c, email="t@example.com", pw="password1234"):
    return c.post("/api/auth/signup", json={"email": email, "password": pw}).json()


def now_code(secret, offset=0):
    return twofa.totp(secret, int(time.time() // 30) + offset)


def test_totp_rfc6238_vector():
    # RFC 6238 부록 B (SHA1, 비밀 '12345678901234567890', T=59 → 94287082 의 뒤 6자리)
    import base64

    secret = base64.b32encode(b"12345678901234567890").decode()
    assert twofa.totp(secret, 59 // 30) == "287082"
    assert twofa.match_step(secret, "287 082", now=59) == 1
    assert twofa.match_step(secret, "000000", now=59) is None


def test_enable_login_disable(client):
    c = client
    s = signup(c)
    tok = s["token"]
    assert c.get("/api/auth/2fa", headers=h(tok)).json() == {"enabled": False, "recoveryLeft": 0, "hasPassword": True}
    # 켜기 시작은 비밀번호를 다시 묻는다(훔친 세션이 자기 인증 앱으로 켜 주인을 내쫓지 못하게)
    assert c.post("/api/auth/2fa/setup", headers=h(tok)).status_code == 403
    assert c.post("/api/auth/2fa/setup", json={"password": "wrong-pass"}, headers=h(tok)).status_code == 403
    setup = c.post("/api/auth/2fa/setup", json={"password": "password1234"}, headers=h(tok)).json()
    assert setup["uri"].startswith("otpauth://totp/note:t%40example.com?secret=")
    secret = setup["secret"]
    # 켜기 전에는 로그인이 바로 된다
    assert "token" in c.post("/api/auth/login", json={"email": "t@example.com", "password": "password1234"}).json()
    assert c.post("/api/auth/2fa/enable", json={"code": "123"}, headers=h(tok)).status_code == 400
    # 켤 때 쓴 시간 칸을 기억한다: 아래 '같은 칸 다시 쓰기' 확인 사이에 30초 경계를 넘으면 now_code()가 다음 칸이 되어
    # 가끔(약 1%) 실패하던 시험이었다
    step = int(time.time() // 30)
    on = c.post("/api/auth/2fa/enable", json={"code": twofa.totp(secret, step)}, headers=h(tok)).json()
    assert on["enabled"] and len(on["recoveryCodes"]) == 10
    assert c.post("/api/auth/2fa/setup", json={"password": "password1234"}, headers=h(tok)).status_code == 409
    # 로그인: 비밀번호 뒤 표를 받고, 코드로 세션
    r = c.post("/api/auth/login", json={"email": "t@example.com", "password": "password1234"}).json()
    assert r["twoFactor"] and "token" not in r
    # 같은 시간 칸의 코드(켤 때 쓴 것)는 다시 못 쓴다
    assert c.post("/api/auth/login/2fa", json={"ticket": r["ticket"], "code": twofa.totp(secret, step)}).status_code == 400
    ok = c.post("/api/auth/login/2fa", json={"ticket": r["ticket"], "code": twofa.totp(secret, step + 1)}).json()
    assert ok["token"] and ok["user"]["email"] == "t@example.com"
    # 표는 한 번만
    assert c.post("/api/auth/login/2fa", json={"ticket": r["ticket"], "code": now_code(secret, 1)}).status_code == 401
    # 복구 코드로 로그인 (한 번만)
    rc = on["recoveryCodes"][0]
    r2 = c.post("/api/auth/login", json={"email": "t@example.com", "password": "password1234"}).json()
    assert "token" in c.post("/api/auth/login/2fa", json={"ticket": r2["ticket"], "code": rc.upper().replace("-", "")}).json()
    r3 = c.post("/api/auth/login", json={"email": "t@example.com", "password": "password1234"}).json()
    assert c.post("/api/auth/login/2fa", json={"ticket": r3["ticket"], "code": rc}).status_code == 400
    assert c.get("/api/auth/2fa", headers=h(tok)).json() == {"enabled": True, "recoveryLeft": 9, "hasPassword": True}
    # 다섯 번 틀리면 표가 사라진다
    for _ in range(4):
        assert c.post("/api/auth/login/2fa", json={"ticket": r3["ticket"], "code": "000000"}).status_code == 400
    assert c.post("/api/auth/login/2fa", json={"ticket": r3["ticket"], "code": now_code(secret, 1)}).status_code == 401
    # 끄기: 코드가 맞아야
    assert c.post("/api/auth/2fa/disable", json={"code": "000000"}, headers=h(tok)).status_code == 400
    assert c.post("/api/auth/2fa/disable", json={"code": on["recoveryCodes"][1]}, headers=h(tok)).json() == {"enabled": False}
    assert "token" in c.post("/api/auth/login", json={"email": "t@example.com", "password": "password1234"}).json()


def test_reset_password_still_asks_code(client):
    c = client
    tok = signup(c)["token"]
    # 이메일을 확인한 계정 (확인 전 계정을 메일로 되찾으면 남이 켜 둔 것일 수 있어 2단계 인증도 지운다 — test_security)
    c.post("/api/auth/confirm", json={"token": last_link(c, "confirm")})
    secret = c.post("/api/auth/2fa/setup", json={"password": "password1234"}, headers=h(tok)).json()["secret"]
    c.post("/api/auth/2fa/enable", json={"code": now_code(secret)}, headers=h(tok))
    assert c.post("/api/auth/reset", json={"email": "t@example.com"}).status_code == 200
    token = last_link(c, "reset")
    r = c.post("/api/auth/reset/confirm", json={"token": token, "password": "newpassword1"}).json()
    assert r["twoFactor"] and "token" not in r


def test_setup_google_only_account_uses_email_code(client, tmp_path):
    """비밀번호 없는(Google로만 만든) 계정은 메일로 받은 코드로 본인 확인 뒤 켜기 시작"""
    import json
    import sqlite3

    c = client
    u = signup(c)
    tok = u["token"]
    con = sqlite3.connect(tmp_path / "note.db")
    con.execute("update users set password_hash = '!' where id = ?", (u["user"]["id"],))
    con.commit()
    con.close()
    assert c.get("/api/auth/2fa", headers=h(tok)).json()["hasPassword"] is False
    assert c.post("/api/auth/2fa/setup", json={"password": "password1234"}, headers=h(tok)).status_code == 403
    assert c.post("/api/ai/account/email-code", headers=h(tok)).status_code == 200
    mails = [json.loads(x) for x in c.outbox.read_text(encoding="utf-8").strip().splitlines()]
    code = [m for m in mails if "본인 확인" in m["subject"]][-1]["body"].split(": ")[1][:6]
    r = c.post("/api/auth/2fa/setup", json={"emailCode": code}, headers=h(tok))
    assert r.status_code == 200 and r.json()["secret"]
    # 메일 코드는 한 번만
    assert c.post("/api/auth/2fa/setup", json={"emailCode": code}, headers=h(tok)).status_code == 403
