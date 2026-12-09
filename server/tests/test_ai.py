"""AI API: 꺼짐/켜짐, 편집 결과 정리, 검색, 글자 인식 캐시, 하루 한도, 받아쓰기"""
import hashlib
import uuid

from test_auth import h, signup

from app import ai


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


def put_note(c, token, title, text, resources=()):
    guid = str(uuid.uuid4())
    entity = {"guid": guid, "title": title, "content": {"type": "doc"}, "contentText": text, "active": True, "updated": 1, "resources": list(resources)}
    r = c.put(f"/api/sync/note/{guid}", json={"entity": entity, "expectedUsn": 0}, headers=h(token))
    assert r.status_code == 200, r.text
    return guid


def test_off_without_key(client):
    t = signup(client)["token"]
    st = client.get("/api/ai/status", headers=h(t)).json()
    assert st["enabled"] is False and st["transcribe"] is False
    assert client.get("/api/health").json()["ai"] is False
    r = client.post("/api/ai/edit", json={"action": "summary", "html": "<p>글</p>"}, headers=h(t))
    assert r.status_code == 503 and "ANTHROPIC_API_KEY" in r.json()["detail"]
    assert client.get("/api/ai/status").status_code == 401


def test_edit_and_sanitize(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    assert c.get("/api/ai/status", headers=h(t)).json()["enabled"] is True
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>오늘 회의에서 예산을 정했다</p>"}, headers=h(t))
    assert r.status_code == 200 and "예산" in r.json()["html"]
    # 고른 글이 없으면 거절, custom은 지시 필요
    assert c.post("/api/ai/edit", json={"action": "summary", "html": "  "}, headers=h(t)).status_code == 422
    assert c.post("/api/ai/edit", json={"action": "custom", "html": "<p>x</p>"}, headers=h(t)).status_code == 422
    r = c.post("/api/ai/edit", json={"action": "title", "context": "<p>예산 회의</p>"}, headers=h(t))
    assert r.json() == {"text": "FAKE 제목"}
    assert c.get("/api/ai/status", headers=h(t)).json()["usedToday"] == 2


def test_sanitize_html():
    dirty = '```html\n<p onclick="x()">안녕<script>alert(1)</script></p><a href="javascript:alert(1)">링크</a><a href="https://a.b">ok</a><img src="x" onerror="y" data-hash="' + "a" * 32 + '"><iframe>x</iframe>\n```'
    out = ai.sanitize_html(dirty)
    assert "script" not in out and "onclick" not in out and "javascript" not in out and "iframe" not in out and "src=" not in out
    assert '<a href="https://a.b">ok</a>' in out and "data-hash" in out and "<p>안녕</p>" in out
    tl = ai.sanitize_html('<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>할 일</p></li></ul>')
    assert 'data-checked="false"' in tl


def test_cleanup_keeps_attachments(make_client, monkeypatch):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    hx = "b" * 32
    ctx = f'<p>{"긴 내용 " * 10}</p><img data-hash="{hx}">'
    r = c.post("/api/ai/edit", json={"action": "cleanup", "context": ctx}, headers=h(t))
    assert r.status_code == 422 and "첨부" in r.json()["detail"]  # 가짜 모델은 첨부를 빠뜨린다 → 버림
    monkeypatch.setattr(ai.FakeProvider, "text", lambda self, **kw: f'<h2>정리</h2><p>내용</p><img data-hash="{hx}">')
    r = c.post("/api/ai/edit", json={"action": "cleanup", "context": ctx}, headers=h(t))
    assert r.status_code == 200 and hx in r.json()["html"]
    assert c.post("/api/ai/edit", json={"action": "cleanup", "context": "<p>짧음</p>"}, headers=h(t)).status_code == 422


def test_daily_limit(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake", ai_daily_limit=2)
    t = signup(c)["token"]
    body = {"action": "fix", "html": "<p>오타</p>"}
    assert c.post("/api/ai/edit", json=body, headers=h(t)).status_code == 200
    assert c.post("/api/ai/edit", json=body, headers=h(t)).status_code == 200
    r = c.post("/api/ai/edit", json=body, headers=h(t))
    assert r.status_code == 429 and "2번" in r.json()["detail"]


def test_search(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    assert c.post("/api/ai/search", json={"query": "예산"}, headers=h(t)).json()["results"] == []
    g1 = put_note(c, t, "회의록", "다음 달 예산은 300만 원으로 정했다")
    put_note(c, t, "장보기", "우유 계란")
    r = c.post("/api/ai/search", json={"query": "예산"}, headers=h(t)).json()
    assert [x["guid"] for x in r["results"]] == [g1] and r["results"][0]["title"] == "회의록" and r["answer"]
    # 다른 사람 노트는 보지 않는다
    t2 = signup(c, "b@example.com")["token"]
    assert c.post("/api/ai/search", json={"query": "예산"}, headers=h(t2)).json()["results"] == []


def test_search_large_uses_keywords(make_client, monkeypatch):
    monkeypatch.setattr(ai, "ALL_AT_ONCE_CHARS", 100)
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    target = put_note(c, t, "여행 계획", "제주 숙소 예약")
    for i in range(30):
        put_note(c, t, f"잡담 {i}", "아무 내용 " * 20)
    r = c.post("/api/ai/search", json={"query": "제주"}, headers=h(t)).json()
    assert r["results"][0]["guid"] == target


def test_recognize_cache_and_search(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    png = b"\x89PNG fake"
    hx = md5(png)
    assert c.post("/api/ai/recognize", json={"hash": hx}, headers=h(t)).status_code == 404
    c.put(f"/api/files/{hx}", content=png, headers={**h(t), "content-type": "image/png"})
    r = c.post("/api/ai/recognize", json={"hash": hx}, headers=h(t))
    assert r.status_code == 200 and "FAKE-OCR" in r.json()["text"]
    used = c.get("/api/ai/status", headers=h(t)).json()["usedToday"]
    # 두 번째는 저장해 둔 것을 돌려줘 횟수를 쓰지 않는다
    assert c.post("/api/ai/recognize", json={"hash": hx}, headers=h(t)).json()["text"] == r.json()["text"]
    assert c.get("/api/ai/status", headers=h(t)).json()["usedToday"] == used
    texts = c.get("/api/ai/texts?since=0", headers=h(t)).json()
    assert len(texts) == 1 and texts[0]["hash"] == hx and texts[0]["kind"] == "ocr"
    assert c.get(f"/api/ai/texts?since={texts[0]['updated']}", headers=h(t)).json() == []
    # 인식한 글자로 AI 검색에서도 찾는다
    g = put_note(c, t, "사진", "", resources=[{"hash": hx, "mime": "image/png", "fileName": "r.png"}])
    res = c.post("/api/ai/search", json={"query": "영수증"}, headers=h(t)).json()["results"]
    assert [x["guid"] for x in res] == [g]
    # 글자 인식이 안 되는 형식
    txt = b"plain"
    c.put(f"/api/files/{md5(txt)}", content=txt, headers={**h(t), "content-type": "text/plain"})
    assert c.post("/api/ai/recognize", json={"hash": md5(txt)}, headers=h(t)).status_code == 415


def test_auto_ocr(make_client):
    import time

    c = make_client(auto_confirm=True, ai_provider="fake", ai_auto_ocr=True)
    t = signup(c)["token"]
    png = b"\x89PNG auto"
    c.put(f"/api/files/{md5(png)}", content=png, headers={**h(t), "content-type": "image/png"})
    for _ in range(50):
        if c.get("/api/ai/texts", headers=h(t)).json():
            break
        time.sleep(0.05)
    assert c.get("/api/ai/texts", headers=h(t)).json()[0]["hash"] == md5(png)


def test_transcribe(make_client, monkeypatch):
    c = make_client(ai_provider="off")
    t = signup(c)["token"]
    assert c.post("/api/ai/transcribe", json={"hash": "c" * 32}, headers=h(t)).status_code == 503
    c = make_client(auto_confirm=True, ai_provider="off", stt_url="http://stt.local/v1")
    t = signup(c, "x@example.com")["token"]
    assert c.get("/api/ai/status", headers=h(t)).json()["transcribe"] is True
    audio = b"OggS fake audio"
    c.put(f"/api/files/{md5(audio)}", content=audio, headers={**h(t), "content-type": "audio/ogg"})
    seen = {}

    def fake(s, data, mime):
        seen["mime"] = mime
        return "안녕하세요 회의를 시작하겠습니다"

    monkeypatch.setattr(ai, "transcribe_bytes", fake)
    r = c.post("/api/ai/transcribe", json={"hash": md5(audio)}, headers=h(t))
    assert r.status_code == 200 and r.json()["text"].startswith("안녕하세요") and seen["mime"] == "audio/ogg"
    png = b"\x89PNG"
    c.put(f"/api/files/{md5(png)}", content=png, headers={**h(t), "content-type": "image/png"})
    assert c.post("/api/ai/transcribe", json={"hash": md5(png)}, headers=h(t)).status_code == 415


def test_unconfirmed_account_cannot_spend_ai(make_client):
    # 아무 주소로나 가입한 계정이 서버 주인의 AI 요금을 쓰지 못하게
    c = make_client(ai_provider="fake")
    t = signup(c)["token"]
    r = c.post("/api/ai/edit", json={"action": "summary", "html": "<p>오늘 회의에서 예산을 정했다</p>"}, headers=h(t))
    assert r.status_code == 403 and "이메일" in r.json()["detail"]
    assert c.get("/api/ai/status", headers=h(t)).json()["usedToday"] == 0
