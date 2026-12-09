"""AI 비서 대화와 MCP 서버(개인 접근 토큰)"""
import uuid

from test_ai import put_note
from test_auth import h, signup

from app import mcp


def put(c, token, kind, entity):
    r = c.put(f"/api/sync/{kind}/{entity['guid']}", json={"entity": entity, "expectedUsn": 0}, headers=h(token))
    assert r.status_code == 200, r.text


def test_chat_uses_notes_and_memory(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    g = put_note(c, t, "여행 계획", "제주 여행 숙소는 바닷가 호텔로 정했다")
    put_note(c, t, "장보기", "우유 계란 빵")
    r = c.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "제주 숙소"}], "memory": ["나는 채식을 한다"]}, headers=h(t))
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["sources"] == [{"guid": g, "title": "여행 계획"}]
    assert "채식" in j["answer"]
    # 마지막 말은 사용자여야, 로그인 필요
    bad = {"messages": [{"role": "assistant", "content": "안녕"}]}
    assert c.post("/api/ai/chat", json=bad, headers=h(t)).status_code == 422
    assert c.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "x"}]}).status_code == 401


def test_chat_off_without_ai(client):
    t = signup(client)["token"]
    r = client.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "x"}]}, headers=h(t))
    assert r.status_code == 503


def rpc(c, token, method, params=None, rid=1):
    body = {"jsonrpc": "2.0", "id": rid, "method": method}
    if params is not None:
        body["params"] = params
    return c.post("/mcp", json=body, headers=h(token))


def test_tokens_and_mcp_read_only(client):
    t = signup(client)["token"]
    nb = str(uuid.uuid4())
    put(client, t, "notebook", {"guid": nb, "name": "일", "isDefault": True})
    g = put_note(client, t, "회의록", "분기 예산 회의 결과")
    # 토큰 만들기 (만들 때만 값이 보인다)
    r = client.post("/api/tokens", json={"name": "Claude 데스크톱"}, headers=h(t))
    assert r.status_code == 200
    tok = r.json()["token"]
    assert tok.startswith("note_") and r.json()["write"] is False
    lst = client.get("/api/tokens", headers=h(t)).json()["tokens"]
    assert len(lst) == 1 and "token" not in lst[0]
    # 토큰은 세션 API에 쓸 수 없다
    assert client.get("/api/sync/state", headers=h(tok)).status_code == 401
    # 인증 없으면 401
    assert rpc(client, "nope", "initialize").status_code == 401
    init = rpc(client, tok, "initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "t", "version": "1"}}).json()
    assert init["result"]["protocolVersion"] == "2025-06-18" and init["result"]["serverInfo"]["name"] == "note"
    note = client.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}, headers=h(tok))
    assert note.status_code == 202
    tools = [x["name"] for x in rpc(client, tok, "tools/list").json()["result"]["tools"]]
    assert "search_notes" in tools and "create_note" not in tools
    res = rpc(client, tok, "tools/call", {"name": "search_notes", "arguments": {"query": "예산"}}).json()["result"]
    assert res["isError"] is False and res["structuredContent"]["results"][0]["guid"] == g
    got = rpc(client, tok, "tools/call", {"name": "get_note", "arguments": {"guid": g}}).json()["result"]["structuredContent"]
    assert got["text"] == "분기 예산 회의 결과"
    # 읽기 전용 토큰으로 쓰기는 거절
    w = rpc(client, tok, "tools/call", {"name": "create_note", "arguments": {"title": "x", "text": "y"}}).json()["result"]
    assert w["isError"] is True and "read-only" in w["content"][0]["text"]
    assert rpc(client, tok, "nope/method").json()["error"]["code"] == -32601
    # 다른 사이트의 브라우저에서 부르면 거절
    assert client.post("/mcp", json={"jsonrpc": "2.0", "id": 1, "method": "ping"}, headers={**h(tok), "origin": "https://evil.example"}).status_code == 403
    # 토큰 지우면 끝
    client.delete(f"/api/tokens/{lst[0]['id']}", headers=h(t))
    assert rpc(client, tok, "ping").status_code == 401


def test_mcp_write(client):
    t = signup(client)["token"]
    nb, nb2, tag = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    put(client, t, "notebook", {"guid": nb, "name": "기본", "isDefault": True})
    put(client, t, "notebook", {"guid": nb2, "name": "프로젝트"})
    put(client, t, "tag", {"guid": tag, "name": "중요", "parentGuid": None})
    tok = client.post("/api/tokens", json={"name": "rw", "write": True}, headers=h(t)).json()["token"]
    before = client.get("/api/sync/state", headers=h(t)).json()["updateCount"]
    out = rpc(client, tok, "tools/call", {"name": "create_note", "arguments": {
        "title": "AI가 만든 노트", "text": "# 할 일\n- [ ] 보고서\n- [x] 메일\n보통 문단", "notebook": "프로젝트", "tags": ["중요", "없는태그"]}}).json()["result"]
    assert out["isError"] is False
    sc = out["structuredContent"]
    assert sc["notebook"] == "프로젝트" and sc["skippedTags"] == ["없는태그"]
    # 동기화로 다른 기기에 내려간다
    items = client.get("/api/sync/chunk?afterUsn=%d&kinds=note" % before, headers=h(t)).json()["items"]
    n = items[0]["entity"]
    assert n["guid"] == sc["guid"] and n["notebookGuid"] == nb2 and n["tagGuids"] == [tag]
    assert n["hasTodo"] and n["hasUncheckedTodo"] and n["todoDone"] == 1
    assert n["contentText"] == "할 일\n보고서\n메일\n보통 문단"
    assert [b["type"] for b in n["content"]["content"]] == ["heading", "taskList", "paragraph"]
    # 덧붙이기
    a = rpc(client, tok, "tools/call", {"name": "append_to_note", "arguments": {"guid": sc["guid"], "text": "- 추가 항목"}}).json()["result"]
    assert a["isError"] is False
    got = rpc(client, tok, "tools/call", {"name": "get_note", "arguments": {"guid": sc["guid"]}}).json()["result"]["structuredContent"]
    assert got["text"].endswith("추가 항목") and got["tags"] == ["중요"]
    bad = rpc(client, tok, "tools/call", {"name": "create_note", "arguments": {"title": "x", "text": "y", "notebook": "없음"}}).json()["result"]
    assert bad["isError"] is True


def test_text_to_nodes():
    nodes = mcp.text_to_nodes("1. 하나\n2. 둘\n\n- 가\n일반")
    assert [n["type"] for n in nodes] == ["orderedList", "paragraph", "bulletList", "paragraph"]
    assert mcp.summarize({"type": "doc", "content": nodes})["contentText"] == "하나\n둘\n가\n일반"


def test_password_reset_revokes_tokens(client):
    from test_auth import last_link
    t = signup(client)["token"]
    tok = client.post("/api/tokens", json={"name": "x"}, headers=h(t)).json()["token"]
    assert rpc(client, tok, "ping").status_code == 200
    client.post("/api/auth/reset", json={"email": "a@example.com"})
    r = client.post("/api/auth/reset/confirm", json={"token": last_link(client, "reset"), "password": "newpass1"})
    assert r.status_code == 200
    # 비밀번호를 재설정하면 외부 AI 연결 토큰도 끊긴다
    assert rpc(client, tok, "ping").status_code == 401
    assert client.get("/api/tokens", headers=h(r.json()["token"])).json()["tokens"] == []
