from test_auth import h
from test_comments import mails, setup


def test_people_and_mention(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    base = f"/api/notes/{owner}/{g}"
    # 남의 노트 사람 목록은 못 본다
    assert c.get(f"{base}/people", headers=h(tb)).status_code == 403
    assert c.get(f"{base}/people", headers=h(ta)).json() == [{"email": "a@example.com", "role": "owner"}]
    # 공유 전에는 언급해도 알리지 않는다
    assert c.post(f"{base}/mentions", json={"email": "b@example.com"}, headers=h(ta)).status_code == 403
    assert c.post(f"{base}/mentions", json={"email": "nobody@example.com"}, headers=h(ta)).status_code == 403
    assert c.put(f"{base}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta)).status_code == 200
    people = c.get(f"{base}/people", headers=h(tb)).json()
    assert {"email": "b@example.com", "role": "read"} in people and len(people) == 2
    before = len(mails(c))
    assert c.post(f"{base}/mentions", json={"email": "B@example.com"}, headers=h(ta)).json() == {"notified": True}
    sent = mails(c)[before:]
    assert len(sent) == 1 and sent[0]["to"] == "b@example.com" and "언급" in sent[0]["subject"] and "a@example.com" in sent[0]["body"]
    # 공유받은 사람도 주인을 언급할 수 있다, 나 자신은 알리지 않는다
    assert c.post(f"{base}/mentions", json={"email": "a@example.com"}, headers=h(tb)).json() == {"notified": True}
    assert c.post(f"{base}/mentions", json={"email": "b@example.com"}, headers=h(tb)).json() == {"notified": False}
    # 볼 수 없는 사람은 언급 알림도 못 보낸다
    assert c.post(f"{base}/mentions", json={"email": "a@example.com"}, headers=h(tz)).status_code == 403
