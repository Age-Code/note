"""3차 보안 점검(2026-12-18)에서 고친 것"""
import hashlib

from test_auth import h, signup


def test_huge_numbers_are_422_not_500(client):
    t = signup(client)["token"]
    for q in ("/api/sync/chunk?afterUsn=99999999999999999999999", "/api/sync/chunk?afterUsn=-9223372036854775809", "/api/ai/texts?since=9223372036854775808"):
        r = client.get(q, headers=h(t))
        assert r.status_code in (422, 503), (q, r.status_code, r.text)


def test_script_like_uploads_are_served_as_binary(client):
    t = signup(client)["token"]
    for mime in ("application/javascript", "text/javascript", "text/ecmascript", "application/x-javascript", "text/css", "application/wasm", "text/xsl", "application/xslt+xml", "text/vbscript"):
        data = f"/* {mime} */ top.pwn=1".encode()
        hh = hashlib.md5(data).hexdigest()
        assert client.put(f"/api/files/{hh}", content=data, headers={**h(t), "content-type": mime}).status_code == 200
        r = client.get(f"/api/files/{hh}", headers=h(t))
        assert r.status_code == 200 and r.content == data
        assert r.headers["content-type"].startswith("application/octet-stream"), (mime, r.headers["content-type"])
        assert r.headers["x-content-type-options"] == "nosniff"
    # 보통 형식은 그대로
    for mime in ("image/png", "application/pdf", "text/plain", "image/svg+xml", "application/json"):
        data = f"x {mime}".encode()
        hh = hashlib.md5(data).hexdigest()
        client.put(f"/api/files/{hh}", content=data, headers={**h(t), "content-type": mime})
        assert client.get(f"/api/files/{hh}", headers=h(t)).headers["content-type"].startswith(mime)


def test_signup_rejects_invisible_and_bidi_characters(client):
    for bad in ("evil\u202egro.ex@ex.com", "a\u200b@ex.com", "a@ex\u2066.com", "\ufeffa@ex.com", "a\u00ad@ex.com"):
        r = client.post("/api/auth/signup", json={"email": bad, "password": "Secret-pass-123"})
        assert r.status_code == 422, (bad, r.status_code)
    # 한글 도메인 같은 정상 국제 주소는 그대로
    assert client.post("/api/auth/signup", json={"email": "user@도메인.한국", "password": "Secret-pass-123"}).status_code == 200
