import json
import uuid

from test_auth import h
from test_files import confirmed
from test_nbshare import put


def setup(c):
    a = confirmed(c, "a@example.com")
    b = confirmed(c, "b@example.com")
    z = confirmed(c, "z@example.com")
    ta, tb, tz, owner = a["token"], b["token"], z["token"], a["user"]["id"]
    nb, g = str(uuid.uuid4()), str(uuid.uuid4())
    put(c, ta, "notebook", nb, {"name": "여행"})
    put(c, ta, "note", g, {"notebookGuid": nb, "title": "일정", "content": {"type": "doc"}, "contentText": "제주 3박", "active": True})
    return ta, tb, tz, owner, g


def mails(c):
    if not c.outbox.exists():
        return []
    return [json.loads(x) for x in c.outbox.read_text(encoding="utf-8").strip().splitlines()]


def test_comment_flow(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    base = f"/api/notes/{owner}/{g}/comments"
    # 공유 전에는 남은 못 본다
    assert c.get(base, headers=h(tb)).status_code == 403
    assert c.post(base, json={"body": "안녕"}, headers=h(tb)).status_code == 403
    # 주인이 댓글
    lst = c.get(base, headers=h(ta)).json()
    assert lst == {"role": "owner", "canResolve": True, "comments": [], "reactions": []}
    assert c.post(base, json={"body": "   "}, headers=h(ta)).status_code == 422
    first = c.post(base, json={"body": "숙소 정해야 함", "quote": " 제주 3박 "}, headers=h(ta)).json()
    assert first["quote"] == "제주 3박" and first["mine"] and first["parentId"] is None and not first["resolved"]
    # 보기 권한으로 공유받은 사람도 읽고 답할 수 있다
    assert c.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta)).status_code == 200
    before = len(mails(c))
    lst = c.get(base, headers=h(tb)).json()
    assert lst["role"] == "read" and not lst["canResolve"] and len(lst["comments"]) == 1 and not lst["comments"][0]["mine"]
    reply = c.post(base, json={"body": "제가 알아볼게요", "parentId": first["id"], "quote": "무시"}, headers=h(tb)).json()
    assert reply["parentId"] == first["id"] and reply["quote"] is None and reply["authorEmail"] == "b@example.com"
    # 답글의 답글은 같은 대화
    again = c.post(base, json={"body": "고마워요", "parentId": reply["id"]}, headers=h(ta)).json()
    assert again["parentId"] == first["id"]
    # 메일 알림: b가 쓰면 주인에게, a가 쓰면 대화 참여자 b에게
    sent = mails(c)[before:]
    assert [m["to"] for m in sent] == ["a@example.com", "b@example.com"] and "일정" in sent[0]["subject"]
    # 남의 댓글은 못 고치고, 보기 권한은 남의 대화를 해결 못 한다
    assert c.put(f"{base}/{first['id']}", json={"body": "x"}, headers=h(tb)).status_code == 403
    assert c.put(f"{base}/{first['id']}/resolved", json={"resolved": True}, headers=h(tb)).status_code == 403
    assert c.put(f"{base}/{reply['id']}", json={"body": "제가 알아볼게요!"}, headers=h(tb)).json()["body"] == "제가 알아볼게요!"
    # 주인이 해결(답글로 해도 첫 댓글에 적용)
    r = c.put(f"{base}/{again['id']}/resolved", json={"resolved": True}, headers=h(ta)).json()
    assert r["id"] == first["id"] and r["resolved"] and r["resolvedBy"] == "a@example.com"
    # 답하면 다시 열린다
    c.post(base, json={"body": "다시 확인", "parentId": first["id"]}, headers=h(tb))
    top = [x for x in c.get(base, headers=h(ta)).json()["comments"] if x["id"] == first["id"]][0]
    assert not top["resolved"]
    # 남의 댓글은 못 지우지만 주인은 지운다. 첫 댓글을 지우면 답글도
    assert c.delete(f"{base}/{first['id']}", headers=h(tb)).status_code == 403
    assert c.delete(f"{base}/{reply['id']}", headers=h(tb)).status_code == 200
    assert len(c.get(base, headers=h(ta)).json()["comments"]) == 3
    assert c.delete(f"{base}/{first['id']}", headers=h(ta)).status_code == 200
    assert c.get(base, headers=h(ta)).json()["comments"] == []
    assert c.delete(f"{base}/{first['id']}", headers=h(ta)).status_code == 404
    # 공유를 끊으면 더 못 본다
    assert c.get(base, headers=h(tz)).status_code == 403


def test_comments_gone_with_note(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    base = f"/api/notes/{owner}/{g}/comments"
    c.post(base, json={"body": "메모"}, headers=h(ta))
    assert c.delete(f"/api/sync/note/{g}", headers=h(ta)).status_code == 200
    assert c.get(base, headers=h(ta)).status_code in (403, 404)
    put(c, ta, "note", g, {"notebookGuid": str(uuid.uuid4()), "title": "다시", "active": True})
    assert c.get(base, headers=h(ta)).json()["comments"] == []


def test_no_mail_after_unshare(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    base = f"/api/notes/{owner}/{g}/comments"
    share = f"/api/notes/{owner}/{g}/share/people"
    c.put(share, json={"email": "b@example.com", "permission": "read"}, headers=h(ta))
    top = c.post(base, json={"body": "시작"}, headers=h(ta)).json()
    c.post(base, json={"body": "b의 답글", "parentId": top["id"]}, headers=h(tb))
    before = len(mails(c))
    c.post(base, json={"body": "a의 답글", "parentId": top["id"]}, headers=h(ta))
    assert [m["to"] for m in mails(c)[before:]] == ["b@example.com"]
    # 공유를 끊으면 대화에 참여했어도 메일이 안 간다
    assert c.delete(share, params={"email": "b@example.com"}, headers=h(ta)).status_code == 200
    assert c.get(base, headers=h(tb)).status_code == 403
    before = len(mails(c))
    c.post(base, json={"body": "끊은 뒤 답글", "parentId": top["id"]}, headers=h(ta))
    assert mails(c)[before:] == []


def test_reactions(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    base = f"/api/notes/{owner}/{g}"
    r = f"{base}/reactions"
    # 볼 수 없는 사람은 못 단다
    assert c.post(r, json={"emoji": "👍", "quote": "제주"}, headers=h(tb)).status_code == 403
    # 이모지가 아니거나 달 곳이 없으면 거절
    assert c.post(r, json={"emoji": "좋아", "quote": "제주"}, headers=h(ta)).status_code == 422
    assert c.post(r, json={"emoji": "<b>", "quote": "제주"}, headers=h(ta)).status_code == 422
    assert c.post(r, json={"emoji": "👍"}, headers=h(ta)).status_code == 422
    # 글에 반응: 켜고 끄기
    assert c.post(r, json={"emoji": "👍", "quote": " 제주 3박 "}, headers=h(ta)).json() == {"on": True}
    c.put(f"{base}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta))
    assert c.post(r, json={"emoji": "👍", "quote": "제주 3박"}, headers=h(tb)).json() == {"on": True}
    lst = c.get(f"{base}/comments", headers=h(tb)).json()["reactions"]
    assert [(x["emoji"], x["quote"], x["authorEmail"], x["mine"]) for x in lst] == [("👍", "제주 3박", "a@example.com", False), ("👍", "제주 3박", "b@example.com", True)]
    assert c.post(r, json={"emoji": "👍", "quote": "제주 3박"}, headers=h(tb)).json() == {"on": False}
    assert len(c.get(f"{base}/comments", headers=h(ta)).json()["reactions"]) == 1
    # 댓글에 반응, 댓글을 지우면 반응도
    cm = c.post(f"{base}/comments", json={"body": "좋아요"}, headers=h(ta)).json()
    assert c.post(r, json={"emoji": "🎉", "commentId": cm["id"]}, headers=h(tb)).json() == {"on": True}
    assert c.post(r, json={"emoji": "🎉", "commentId": "없는id"}, headers=h(tb)).status_code == 404
    lst = c.get(f"{base}/comments", headers=h(ta)).json()["reactions"]
    assert any(x["commentId"] == cm["id"] and x["quote"] is None for x in lst)
    c.delete(f"{base}/comments/{cm['id']}", headers=h(ta))
    lst = c.get(f"{base}/comments", headers=h(ta)).json()["reactions"]
    assert all(x["commentId"] is None for x in lst)
    # 남은 반응이 공유가 끊긴 사람에게는 안 보인다
    assert c.get(f"{base}/comments", headers=h(tz)).status_code == 403
