"""AI 정리 비서·회의 요약"""
import uuid

from test_ai import put_note
from test_auth import h, signup


def put_entity(c, t, kind, entity):
    g = entity["guid"]
    r = c.put(f"/api/sync/{kind}/{g}", json={"entity": entity, "expectedUsn": 0}, headers=h(t))
    assert r.status_code == 200, r.text
    return g


def test_meeting_summary(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    assert c.post("/api/ai/edit", json={"action": "meeting", "context": "<p>짧음</p>"}, headers=h(t)).status_code == 422
    r = c.post("/api/ai/edit", json={"action": "meeting", "context": "<p>민수: 출시는 다음 주 금요일로 하죠. 지영이 디자인 검토를 맡기로 했습니다.</p>"}, headers=h(t))
    assert r.status_code == 200, r.text
    html = r.json()["html"]
    assert "회의 요약" in html and 'data-type="taskList"' in html and "출시" in html


def test_organize(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    nb_inbox = put_entity(c, t, "notebook", {"guid": str(uuid.uuid4()), "name": "받은 노트", "active": True})
    nb_meet = put_entity(c, t, "notebook", {"guid": str(uuid.uuid4()), "name": "회의", "active": True})
    tag = put_entity(c, t, "tag", {"guid": str(uuid.uuid4()), "name": "회의록", "parentGuid": None})
    g1 = put_note(c, t, "", "주간 회의: 출시 일정")
    g2 = put_note(c, t, "장보기", "우유 계란")
    # 이미 회의 노트북에 태그까지 있는 노트는 제안하지 않는다
    g3 = str(uuid.uuid4())
    put_entity(c, t, "note", {"guid": g3, "title": "회의 2", "notebookGuid": nb_meet, "tagGuids": [tag], "content": {"type": "doc"}, "contentText": "회의 내용", "active": True})
    r = c.post("/api/ai/organize", json={"guids": [g1, g2, g3, str(uuid.uuid4())]}, headers=h(t))
    assert r.status_code == 200, r.text
    sug = r.json()["suggestions"]
    assert [s["guid"] for s in sug] == [g1]
    assert sug[0]["notebook"] == {"guid": nb_meet, "name": "회의"} and sug[0]["tags"] == [{"guid": tag, "name": "회의록"}]
    assert nb_inbox
    assert c.post("/api/ai/organize", json={"guids": []}, headers=h(t)).status_code == 422
    assert c.post("/api/ai/organize", json={"guids": [str(uuid.uuid4())]}, headers=h(t)).status_code == 422


def test_organize_new_notebook_for_note_without_one(make_client):
    c = make_client(auto_confirm=True, ai_provider="fake")
    t = signup(c)["token"]
    g = put_note(c, t, "주간", "회의 내용")
    sug = c.post("/api/ai/organize", json={"guids": [g]}, headers=h(t)).json()["suggestions"]
    assert sug[0]["notebook"] == {"guid": None, "name": "회의"}
