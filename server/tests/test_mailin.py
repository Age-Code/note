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


def test_mail_respects_quota_and_retries(make_client, tmp_path, monkeypatch):
    drop = tmp_path / "drop"
    drop.mkdir()
    c = make_client(mailin_address="note@example.com", mailin_dir=str(drop), mailin_minutes=0, user_quota_mb=1)
    t = signup(c)["token"]
    put(c, t, "notebook", {"guid": str(uuid.uuid4()), "name": "기본", "isDefault": True})
    addr = c.get("/api/mailin", headers=h(t)).json()["address"]
    small, big = b"s" * 1000, b"b" * (2 * 1024 * 1024)
    (drop / "a.eml").write_bytes(make(addr, "큰 첨부", text="본문", attach=[("작은.bin", small, "application/octet-stream"), ("큰.bin", big, "application/octet-stream")]))
    s = c.app.state.settings
    conn = db.connect(s.database)
    try:
        assert mailin.poll(conn, s) == 1
        # 한도(1 MB)를 넘는 첨부는 저장하지 않고, 노트에 빠졌다고 남긴다
        used = conn.execute("select coalesce(sum(size), 0) from files").fetchone()[0]
        assert used == len(small)
        note = c.get("/api/sync/chunk?afterUsn=0&kinds=note", headers=h(t)).json()["items"][0]["entity"]
        assert [r["fileName"] for r in note["resources"]] == ["작은.bin"]
        assert "빠진 첨부: 큰.bin" in note["contentText"]
        # 처리 중 예외가 나면 메일을 지우지 않고 다음에 다시, 계속 실패하면 .failed로 남긴다
        (drop / "b.eml").write_bytes(make(addr, "실패", text="x"))
        def boom(*a, **k):
            raise RuntimeError("일시 오류")
        monkeypatch.setattr(mailin, "to_note", boom)
        for _ in range(mailin.MAX_TRIES - 1):
            assert mailin.poll(conn, s) == 0
            assert (drop / "b.eml").exists()
        mailin.poll(conn, s)
        assert not (drop / "b.eml").exists() and (drop / "b.failed").exists()
    finally:
        conn.close()


def test_gmail_style_korean_mail(make_client, tmp_path):
    """Gmail처럼 제목은 =?UTF-8?B?…?=, 본문은 multipart/alternative + base64인 한국어 메일"""
    drop = tmp_path / "drop"
    drop.mkdir()
    c = make_client(mailin_address="note@example.com", mailin_dir=str(drop), mailin_minutes=0)
    t = signup(c)["token"]
    tag = str(uuid.uuid4())
    put(c, t, "tag", {"guid": tag, "name": "메일", "parentGuid": None})
    addr = c.get("/api/mailin", headers=h(t)).json()["address"]
    raw = gmail_raw(addr)
    (drop / "g.eml").write_bytes(raw)
    conn = db.connect(c.app.state.settings.database)
    try:
        assert mailin.poll(conn, c.app.state.settings) == 1
    finally:
        conn.close()
    n = c.get("/api/sync/chunk?afterUsn=0&kinds=note", headers=h(t)).json()["items"][0]["entity"]
    assert n["title"] == "테스트" and n["tagGuids"] == [tag]
    assert n["contentText"] == "테스트 본문입니다"


def gmail_raw(addr):
    import base64
    b64 = lambda s: base64.b64encode(s.encode()).decode()  # noqa: E731
    return (
        f"Delivered-To: {addr}\nMIME-Version: 1.0\nSubject: =?UTF-8?B?{b64('테스트 #메일')}?=\n"
        f"From: =?UTF-8?B?{b64('보낸 사람')}?= <x@gmail.com>\nTo: {addr}\n"
        'Content-Type: multipart/alternative; boundary="b1"\n\n'
        '--b1\nContent-Type: text/plain; charset="UTF-8"\nContent-Transfer-Encoding: base64\n\n'
        f"{b64('테스트 본문입니다' + chr(13) + chr(10))}\n"
        '--b1\nContent-Type: text/html; charset="UTF-8"\nContent-Transfer-Encoding: base64\n\n'
        f"{b64('<div dir=\"ltr\">테스트 본문입니다</div>')}\n--b1--\n"
    ).replace("\n", "\r\n").encode()


class FakeImap:
    """imaplib.IMAP4_SSL 대신: SEARCH·FETCH(헤더/전체)·STORE·EXPUNGE만"""

    def __init__(self, box):
        self.box = box  # {id: {"raw": bytes, "flags": set}}
        self.searched = None

    def login(self, *a):
        return "OK", [b""]

    def select(self, *a):
        return "OK", [b"1"]

    def search(self, charset, *crit):
        self.searched = crit
        ids = [k for k, v in self.box.items() if "\\Deleted" not in v["flags"]]
        return "OK", [" ".join(ids).encode()]

    def fetch(self, i, what):
        raw = self.box[i.decode()]["raw"]
        if "HEADER.FIELDS" in what:
            head = raw.split(b"\r\n\r\n", 1)[0]
            keep = [ln for ln in head.split(b"\r\n") if ln.split(b":")[0].lower() in (b"to", b"cc", b"delivered-to")]
            raw = b"\r\n".join(keep) + b"\r\n\r\n"
        assert "PEEK" in what  # 읽음 표시를 바꾸지 않는다
        return "OK", [(f"{i.decode()} (BODY[] {{{len(raw)}}}".encode(), raw), b")"]

    def store(self, i, op, flag):
        self.box[i.decode()]["flags"].add(flag)
        return "OK", [b""]

    def expunge(self):
        for k in [k for k, v in self.box.items() if "\\Deleted" in v["flags"]]:
            del self.box[k]
        return "OK", [b""]

    def logout(self):
        return "BYE", [b""]


def test_imap_reads_seen_mail_and_leaves_others(make_client, monkeypatch):
    c = make_client(mailin_address="note@example.com", mailin_imap_host="imap.example.com", mailin_imap_user="u", mailin_imap_password="p", mailin_minutes=0)
    t = signup(c)["token"]
    addr = c.get("/api/mailin", headers=h(t)).json()["address"]
    box = {
        # 사람이 메일함에서 먼저 열어 본(읽음) 메일도 들어와야 한다
        "1": {"raw": gmail_raw(addr), "flags": {"\\Seen"}},
        # 코드가 없는 다른 메일은 건드리지 않는다
        "2": {"raw": make("someone@example.com", "개인 메일", text="지우면 안 됨").replace(b"\n", b"\r\n"), "flags": set()},
    }
    fake = FakeImap(box)
    monkeypatch.setattr(mailin.imaplib, "IMAP4_SSL", lambda *a, **k: fake)
    conn = db.connect(c.app.state.settings.database)
    try:
        assert mailin.poll(conn, c.app.state.settings) == 1
    finally:
        conn.close()
    assert "UNSEEN" not in fake.searched
    assert list(box) == ["2"] and box["2"]["flags"] == set()
    n = c.get("/api/sync/chunk?afterUsn=0&kinds=note", headers=h(t)).json()["items"]
    n = [i["entity"] for i in n if i["kind"] == "note"][0]
    assert n["title"] == "테스트" and n["contentText"] == "테스트 본문입니다"
