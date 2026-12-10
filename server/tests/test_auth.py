from conftest import last_link


def signup(c, email="a@example.com", pw="secret123"):
    r = c.post("/api/auth/signup", json={"email": email, "password": pw})
    assert r.status_code == 200, r.text
    return r.json()


def h(token):
    return {"authorization": f"Bearer {token}"}


def test_health(client):
    assert client.get("/api/health").json()["app"] == "note"
    assert client.get("/api/nope").status_code == 404


def test_signup_login_logout(client):
    s = signup(client, "A@Example.com")
    assert s["user"]["email"] == "a@example.com"
    assert s["user"]["emailConfirmed"] is False
    assert client.get("/api/auth/me", headers=h(s["token"])).json()["email"] == "a@example.com"

    assert client.post("/api/auth/signup", json={"email": "a@example.com", "password": "secret123"}).status_code == 409
    bad = client.post("/api/auth/login", json={"email": "a@example.com", "password": "wrong!!"})
    assert bad.status_code == 401 and "맞지 않습니다" in bad.json()["detail"]
    assert client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "secret123"}).status_code == 401

    t2 = client.post("/api/auth/login", json={"email": " a@EXAMPLE.com", "password": "secret123"}).json()["token"]
    assert client.post("/api/auth/logout", headers=h(t2)).status_code == 200
    assert client.get("/api/auth/me", headers=h(t2)).status_code == 401
    # 다른 세션은 그대로
    assert client.get("/api/auth/me", headers=h(s["token"])).status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.get("/api/auth/me", headers=h("garbage")).status_code == 401


def test_validation(client):
    assert client.post("/api/auth/signup", json={"email": "nope", "password": "secret123"}).status_code == 422
    r = client.post("/api/auth/signup", json={"email": "b@example.com", "password": "123"})
    assert r.status_code == 422 and "8~64" in r.json()["detail"]
    assert client.post("/api/auth/signup", json={"email": "b@example.com"}).status_code == 422


def test_confirm_email(client):
    s = signup(client)
    token = last_link(client, "confirm")
    r = client.post("/api/auth/confirm", json={"token": token})
    assert r.json()["email"] == "a@example.com"
    assert client.get("/api/auth/me", headers=h(s["token"])).json()["emailConfirmed"] is True
    assert client.post("/api/auth/confirm", json={"token": token}).status_code == 400  # 한 번만


def test_resend_confirm(client):
    s = signup(client)
    first = last_link(client, "confirm")
    assert client.post("/api/auth/confirm/resend", headers=h(s["token"])).status_code == 200
    second = last_link(client, "confirm")
    assert first != second
    assert client.post("/api/auth/confirm", json={"token": first}).status_code == 400  # 예전 링크는 무효
    assert client.post("/api/auth/confirm", json={"token": second}).status_code == 200


def test_password_reset(client):
    s = signup(client)
    assert client.post("/api/auth/reset", json={"email": "a@example.com"}).status_code == 200
    token = last_link(client, "reset")
    # 없는 계정도 같은 답 (가입 여부를 알려 주지 않음)
    assert client.post("/api/auth/reset", json={"email": "ghost@example.com"}).status_code == 200
    assert client.post("/api/auth/reset/confirm", json={"token": token, "password": "1"}).status_code == 422
    r = client.post("/api/auth/reset/confirm", json={"token": token, "password": "newpass1"})
    assert r.status_code == 200
    assert r.json()["user"]["emailConfirmed"] is True
    # 예전 세션은 끊기고 새 비밀번호로만 로그인
    assert client.get("/api/auth/me", headers=h(s["token"])).status_code == 401
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "secret123"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "newpass1"}).status_code == 200
    assert client.post("/api/auth/reset/confirm", json={"token": token, "password": "again1234"}).status_code == 400


def test_login_rate_limit(client):
    signup(client)
    for _ in range(10):
        client.post("/api/auth/login", json={"email": "a@example.com", "password": "wrong!!"})
    r = client.post("/api/auth/login", json={"email": "a@example.com", "password": "secret123"})
    assert r.status_code == 429


def test_signup_closed_and_auto_confirm(make_client):
    closed = make_client(allow_signup=False)
    assert closed.post("/api/auth/signup", json={"email": "a@example.com", "password": "secret123"}).status_code == 403
    auto = make_client(auto_confirm=True)
    assert signup(auto, "c@example.com")["user"]["emailConfirmed"] is True


def test_mail_needs_public_url_when_smtp_set(make_client):
    c = make_client(smtp_host="smtp.invalid")
    r = c.post("/api/auth/signup", json={"email": "a@example.com", "password": "secret123"})
    assert r.status_code == 503 and "NOTE_PUBLIC_URL" in r.json()["detail"]


def test_sync_requires_login(client):
    assert client.get("/api/sync/state").status_code == 401
    assert client.get("/api/shares/with-me").status_code == 401


def test_sync_validation(client):
    t = signup(client)["token"]
    g = "8f14e45f-ceea-4e7a-9b5c-1a2b3c4d5e6f"
    assert client.put(f"/api/sync/blob/{g}", json={"entity": {"guid": g}, "expectedUsn": 0}, headers=h(t)).status_code == 422
    assert client.put("/api/sync/note/xyz", json={"entity": {"guid": "xyz"}, "expectedUsn": 0}, headers=h(t)).status_code == 422
    other = "11111111-2222-4333-8444-555555555555"
    assert client.put(f"/api/sync/note/{g}", json={"entity": {"guid": other}, "expectedUsn": 0}, headers=h(t)).status_code == 422
    r = client.put(f"/api/sync/note/{g}", json={"entity": {"guid": g, "title": "x", "usn": 99, "dirty": True}, "expectedUsn": 0}, headers=h(t))
    assert r.json() == {"ok": True, "usn": 1}
    ch = client.get("/api/sync/chunk?afterUsn=0&maxEntries=10", headers=h(t)).json()
    assert ch["items"][0]["entity"] == {"guid": g, "title": "x", "usn": 1, "dirty": False}


def test_static_spa(make_client, tmp_path):
    d = tmp_path / "dist"
    (d / "assets").mkdir(parents=True)
    (d / "index.html").write_text("<html>note</html>")
    (d / "assets" / "a.js").write_text("x")
    c = make_client(static_dir=d)
    assert c.get("/").text == "<html>note</html>"
    assert c.get("/?share=abc").text == "<html>note</html>"
    assert c.get("/assets/a.js").headers["cache-control"].startswith("public")
    assert c.get("/../../etc/passwd").text == "<html>note</html>"
    assert c.get("/api/nope").status_code == 404


def test_old_short_password_still_logs_in(client, tmp_path):
    """최소 길이를 8자로 올린 뒤에도 예전(6~7자)에 만든 계정은 로그인된다. 새로 정할 때만 8자."""
    import sqlite3

    from app.security import hash_password

    signup(client)
    db = sqlite3.connect(tmp_path / "note.db")
    db.execute("update users set password_hash = ? where email = ?", (hash_password("old123"), "a@example.com"))
    db.commit()
    db.close()
    assert client.post("/api/auth/login", json={"email": "a@example.com", "password": "old123"}).status_code == 200
    r = client.post("/api/auth/signup", json={"email": "c@example.com", "password": "seven77"})
    assert r.status_code == 422 and "8~64" in r.json()["detail"]
