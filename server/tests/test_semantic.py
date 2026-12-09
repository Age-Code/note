import math
import uuid

from app import semantic
from app.semantic import tokens
from test_auth import h
from test_files import confirmed
from test_nbshare import put


def note(c, t, title, text):
    g = str(uuid.uuid4())
    put(c, t, "note", g, {"title": title, "content": {"type": "doc"}, "contentText": text, "active": True})
    return g


def test_tokens():
    assert tokens("회의록 Meeting 2026") == ["회의", "의록", "meeting", "2026"]
    assert tokens("a 가") == ["가"]


def seed(c):
    t = confirmed(c, "a@example.com")["token"]
    g1 = note(c, t, "주간 회의록", "프로젝트 일정 회의. 디자인 검토와 출시 일정을 정했다.")
    g2 = note(c, t, "회의 메모", "출시 일정 회의에서 디자인 검토가 늦어졌다.")
    g3 = note(c, t, "장보기", "우유 계란 빵 사과")
    return t, g1, g2, g3


def test_ngram_search_and_related(client):
    c = client
    t, g1, g2, g3 = seed(c)
    assert c.get("/api/semantic/status", headers=h(t)).json() == {"mode": "ngram"}
    r = c.post("/api/semantic/search", json={"query": "출시 일정 회의"}, headers=h(t)).json()
    assert r["mode"] == "ngram"
    guids = [x["guid"] for x in r["results"]]
    assert set(guids[:2]) == {g1, g2} and g3 not in guids
    rel = c.get(f"/api/semantic/related/{g1}", headers=h(t)).json()["results"]
    assert [x["guid"] for x in rel] == [g2]
    # 남의 노트는 섞이지 않는다
    tb = confirmed(c, "b@example.com")["token"]
    assert c.post("/api/semantic/search", json={"query": "출시 일정 회의"}, headers=h(tb)).json()["results"] == []
    assert c.get(f"/api/semantic/related/{g1}", headers=h(tb)).json()["results"] == []


def fake_embed(s, texts):
    # 단어 몇 개를 축으로 하는 가짜 벡터 — '회의'와 'meeting'을 같은 뜻으로 본다
    axes = [("회의", "meeting", "출시"), ("우유", "milk", "빵"), ("여행", "trip")]
    return [[float(sum(t.lower().count(w) for w in ax)) + 0.01 for ax in axes] for t in texts]


def test_embed_mode(make_client, monkeypatch):
    calls = []

    def counting(s, texts):
        calls.append(len(texts))
        return fake_embed(s, texts)

    monkeypatch.setattr(semantic, "embed_texts", counting)
    semantic._vec_cache.clear()
    c = make_client(embed_url="http://embed.invalid/v1")
    t, g1, g2, g3 = seed(c)
    r = c.post("/api/semantic/search", json={"query": "meeting"}, headers=h(t)).json()
    assert r["mode"] == "embed" and {x["guid"] for x in r["results"]} == {g1, g2}
    assert calls == [3, 1]
    # 바뀐 노트가 없으면 노트 벡터는 다시 만들지 않는다
    semantic._vec_cache.clear()
    r = c.post("/api/semantic/search", json={"query": "milk"}, headers=h(t)).json()
    assert [x["guid"] for x in r["results"]] == [g3] and calls == [3, 1, 1]
    rel = c.get(f"/api/semantic/related/{g2}", headers=h(t)).json()
    assert [x["guid"] for x in rel["results"]] == [g1]


def test_embed_failure_falls_back(make_client, monkeypatch):
    def boom(s, texts):
        raise semantic.EmbedError("연결 실패")

    monkeypatch.setattr(semantic, "embed_texts", boom)
    c = make_client(embed_url="http://embed.invalid/v1")
    t, g1, g2, g3 = seed(c)
    r = c.post("/api/semantic/search", json={"query": "출시 일정"}, headers=h(t)).json()
    assert r["mode"] == "ngram" and r["warning"] == "연결 실패" and r["results"]
