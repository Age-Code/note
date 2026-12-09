import pytest

from app import linkpreview
from test_auth import h, signup


def test_parse():
    doc = """<html><head><title> 예전 제목 </title>
    <meta property="og:title" content="새 기능 &amp; 소식">
    <meta content="설명입니다" name="description">
    <meta property="og:image" content="/img/a.png"><meta property="og:site_name" content="예제"></head></html>"""
    out = linkpreview.parse("https://example.com/post", doc)
    assert out == {"url": "https://example.com/post", "title": "새 기능 & 소식", "description": "설명입니다", "image": "https://example.com/img/a.png", "site": "예제"}
    out = linkpreview.parse("http://example.com/", "<title>T</title><meta property='og:image' content='http://x/a.png'>")
    assert out["title"] == "T" and out["image"] == "" and out["site"] == "example.com"


@pytest.mark.parametrize("url", ["http://127.0.0.1/", "http://localhost/", "http://10.0.0.1/", "http://169.254.169.254/latest", "http://[::1]/", "ftp://example.com/", "http://example.com:8080/", "http://user:pw@example.com/"])
def test_blocked(url):
    with pytest.raises(linkpreview.Blocked):
        linkpreview.fetch(url)


def test_endpoint(client, monkeypatch):
    t = signup(client)["token"]
    monkeypatch.setattr(linkpreview, "fetch", lambda u: (u, "<title>안녕</title>"))
    r = client.get("/api/link-preview", params={"url": "https://example.org/x"}, headers=h(t))
    assert r.json()["title"] == "안녕"
    assert client.get("/api/link-preview", params={"url": "https://example.org/x"}).status_code == 401

    def bad(u):
        raise linkpreview.Blocked("내부 주소는 미리 볼 수 없습니다.")
    monkeypatch.setattr(linkpreview, "fetch", bad)
    assert client.get("/api/link-preview", params={"url": "http://10.1.1.1/"}, headers=h(t)).status_code == 422
