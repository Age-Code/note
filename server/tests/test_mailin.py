"""메일로 노트 넣기: 주소 코드, 제목의 @노트북 #태그, HTML 본문, 첨부, 폴더 읽기"""
import hashlib
import uuid
from email.message import EmailMessage

from test_auth import h, signup

from app import db, mailin


def put(c, token, kind, entity):
    r = c.put(f"/api/sync/{kind}/{entity['guid']}", json={"entity": entity, "expectedUsn": 0}, headers=h(token))
    assert r.status_code == 200, r.text


def make(to, subject, text=None, html=None, attach=None):
    m = EmailMessage()
    m["From"] = "친구 <friend@example.com>"
    m["To"] = to
    m["Subject"] = subject
    if text is not None:
        m.set_content(text)
    if html is not None:
        if text is None:
            m.set_content(html, subtype="html")
        else:
            m.add_alternative(html, subtype="html")
    for name, data, mt in attach or []:
        main, sub = mt.split("/")
        m.add_attachment(data, maintype=main, subtype=sub, filename=name)
    return m.as_bytes()


def test_off_by_default(client):
    t = signup(client)["token"]
    assert client.get("/api/mailin", headers=h(t)).json() == {"enabled": False, "address": None}
    assert client.get("/api/health").json()["mailin"] is False


def test_mail_to_note(make_client, tmp_path):
    drop = tmp_path / "drop"
    drop.mkdir()
    c = make_client(mailin_address="note@example.com", mailin_dir=str(drop), mailin_minutes=0)
    t = signup(c)["token"]
    nb, nb2, tag = str(uuid.uuid4()), str(uuid.uuid4()), str(uuid.uuid4())
    put(c, t, "notebook", {"guid": nb, "name": "기본", "isDefault": True})
    put(c, t, "notebook", {"guid": nb2, "name": "업무"})
    put(c, t, "tag", {"guid": tag, "name": "중요", "parentGuid": None})
    addr = c.get("/api/mailin", headers=h(t)).json()["address"]
    assert addr.startswith("note+") and addr.endswith("@example.com")
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 50
    (drop / "a.eml").write_bytes(make(addr, "회의록 @업무 #중요 #없음", text="첫 줄\n- 할 일", attach=[("사진.png", png, "image/png"), ("자료.pdf", b"%PDF-1.4 x", "application/pdf")]))
    (drop / "b.eml").write_bytes(make(f"Someone <{addr}>", "웹 글", html="<html><head><style>x{}</style></head><body><p>안녕 <b>세상</b></p><ul><li>하나</li></ul></body></html>"))
    (drop / "c.eml").write_bytes(make("note+zzzzzzzzzzzz@example.com", "모르는 사람", text="x"))
    conn = db.connect(c.app.state.settings.database)
    try:
        assert mailin.poll(conn, c.app.state.settings) == 2
    finally:
        conn.close()
    assert not list(drop.glob("*.eml"))
    items = [i["entity"] for i in c.get("/api/sync/chunk?afterUsn=0&kinds=note", headers=h(t)).json()["items"]]
    by = {n["title"]: n for n in items}
    a = by["회의록"]
    assert a["notebookGuid"] == nb2 and a["tagGuids"] == [tag] and a["attributes"]["source"] == "mail.smtp"
    assert a["contentText"].startswith("첫 줄\n할 일")
    kinds = [n["type"] for n in a["content"]["content"]]
    assert kinds[-2:] == ["image", "attachment"]
    hx = hashlib.md5(png).hexdigest()
    assert a["resources"][0]["hash"] == hx
    assert c.get(f"/api/files/{hx}", headers=h(t)).content == png
    b = by["웹 글"]
    assert b["notebookGuid"] == nb and "안녕 세상" in b["contentText"] and "하나" in b["contentText"] and "x{}" not in b["contentText"]
    # 주소를 새로 만들면 옛 주소는 안 먹힌다
    new = c.post("/api/mailin/reset", headers=h(t)).json()["address"]
    assert new != addr


def test_parse_subject():
    assert mailin.parse_subject("장보기 목록 @집 #마트 #주말") == ("장보기 목록", "집", ["마트", "주말"])
    assert mailin.parse_subject("이메일 a@b.com 확인") == ("이메일 a@b.com 확인", None, [])
