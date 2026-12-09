"""함께 보기: 같은 노트를 연 사람과 커서"""
from test_auth import h
from test_comments import setup

from app import presence


def test_presence(client, monkeypatch):
    presence.reset()
    ta, tb, tz, owner, g = setup(client)
    url = f"/api/notes/{owner}/{g}/presence"
    # 공유받지 않은 사람은 못 본다
    assert client.post(url, json={}, headers=h(tb)).status_code == 403
    client.put(f"/api/notes/{owner}/{g}/share/people", json={"email": "b@example.com", "permission": "modify"}, headers=h(ta))
    assert client.post(url, json={"anchor": 3, "head": 3}, headers=h(ta)).json() == {"peers": []}
    r = client.post(url, json={"anchor": 5, "head": 9, "editing": True}, headers=h(tb)).json()["peers"]
    assert [p["name"] for p in r] == ["a"] and r[0]["head"] == 3 and r[0]["color"].startswith("#")
    r = client.post(url, json={"anchor": 4, "head": 4}, headers=h(ta)).json()["peers"]
    assert r[0]["name"] == "b" and r[0]["anchor"] == 5 and r[0]["editing"] is True and "user" not in r[0]
    # 떠나면 사라짐
    client.delete(url, headers=h(tb))
    assert client.post(url, json={}, headers=h(ta)).json()["peers"] == []
    # 15초 지나면 사라짐
    client.post(url, json={}, headers=h(tb))
    real = presence.time.monotonic
    monkeypatch.setattr(presence.time, "monotonic", lambda: real() + 20)
    assert presence.peers(owner, g, "nobody") == []
