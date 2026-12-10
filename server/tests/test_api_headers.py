"""API 응답 머리글 (2차 보안 점검): 캐시에 남지 않고, 문서로 열어도 아무것도 실행하지 않는다"""
import hashlib

from test_auth import h, signup

from app import main


def test_api_json_is_no_store_with_strict_csp(client):
    t = signup(client)["token"]
    for r in (client.get("/api/auth/me", headers=h(t)), client.get("/api/health"), client.get("/api/auth/me"), client.post("/api/auth/login", json={})):
        assert r.headers["cache-control"] == "no-store", r.request.url
        assert r.headers["content-security-policy"] == main.API_CSP
    r = client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "tools/list"})
    assert r.headers["cache-control"] == "no-store"


def test_routes_with_own_cache_keep_it(client):
    t = signup(client)["token"]
    data = b"hello"
    hsh = hashlib.md5(data).hexdigest()
    client.put(f"/api/files/{hsh}", content=data, headers={**h(t), "content-type": "text/plain"})
    r = client.get(f"/api/files/{hsh}", headers=h(t))
    assert r.headers["cache-control"].startswith("private")
    # 첨부는 자기 CSP(sandbox)를 그대로 쓴다
    assert "sandbox" in r.headers["content-security-policy"]
