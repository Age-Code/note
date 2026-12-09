import hashlib
import uuid
from email import policy
from email.parser import BytesParser

from app import mailer
from app.config import Settings
from app.sendnote import render
from test_auth import h
from test_comments import mails, setup
from test_nbshare import put


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


def test_send_note(client):
    c = client
    ta, tb, tz, owner, g = setup(c)
    img, doc = b"\x89PNG fake", b"%PDF-1.4 fake"
    hi, hd = md5(img), md5(doc)
    assert c.put(f"/api/files/{hi}", content=img, headers={**h(ta), "content-type": "image/png"}).status_code == 200
    assert c.put(f"/api/files/{hd}", content=doc, headers={**h(ta), "content-type": "application/pdf"}).status_code == 200
    g2 = str(uuid.uuid4())
    content = {"type": "doc", "content": [
        {"type": "paragraph", "content": [{"type": "text", "text": "<b>굵게</b>", "marks": [{"type": "bold"}]},
                                          {"type": "text", "text": "링크", "marks": [{"type": "link", "attrs": {"href": "javascript:alert(1)"}}]}]},
        {"type": "image", "attrs": {"hash": hi, "mime": "image/png", "fileName": "사진.png"}},
        {"type": "attachment", "attrs": {"hash": hd, "mime": "application/pdf", "fileName": "표.pdf"}},
        {"type": "encrypted", "attrs": {"data": "CIPHERTEXT"}},
    ]}
    put(c, ta, "note", g2, {"title": "회의\n메모", "content": content, "contentText": "", "active": True})
    base = f"/api/notes/{owner}/{g2}/send"
    # 남은 못 보낸다, 보기 권한도 못 보낸다
    assert c.post(base, json={"to": ["x@example.com"]}, headers=h(tb)).status_code == 403
    assert c.put(f"/api/notes/{owner}/{g2}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(ta)).status_code == 200
    assert c.post(base, json={"to": ["x@example.com"]}, headers=h(tb)).status_code == 403
    # 주소 검사
    assert c.post(base, json={"to": []}, headers=h(ta)).status_code == 422
    assert c.post(base, json={"to": ["not-an-email"]}, headers=h(ta)).status_code == 422
    assert c.post(base, json={"to": [f"p{i}@example.com" for i in range(6)]}, headers=h(ta)).status_code == 422
    before = len(mails(c))
    r = c.post(base, json={"to": ["X@example.com", "x@example.com", "y@example.com"], "message": "읽어 보세요"}, headers=h(ta))
    assert r.status_code == 200 and r.json() == {"sent": 2, "attachments": 2, "leftOut": []}
    sent = mails(c)[before:]
    assert [m["to"] for m in sent] == ["x@example.com", "y@example.com"]
    m = sent[0]
    assert m["subject"] == "[note] 회의 메모" and m["replyTo"] == "a@example.com"
    assert "읽어 보세요" in m["body"] and "<b>굵게</b>" in m["body"]
    assert "&lt;b&gt;굵게&lt;/b&gt;" in m["html"] and "javascript:" not in m["html"] and "CIPHERTEXT" not in m["html"]
    assert f"cid:{hi}@note" in m["html"]
    assert {a["name"]: a["cid"] for a in m["attachments"]} == {"사진.png": f"{hi}@note", "표.pdf": None}


def test_send_needs_mail(tmp_path):
    from fastapi.testclient import TestClient

    from app.main import create_app
    from test_auth import signup

    c = TestClient(create_app(Settings(database=tmp_path / "n.db", mail_outbox=None, auto_confirm=True)))
    t = signup(c, "a@example.com", "password1234")["token"]
    g = str(uuid.uuid4())
    put(c, t, "note", g, {"title": "x", "content": {"type": "doc"}, "contentText": "", "active": True})
    me = c.get("/api/auth/me", headers=h(t)).json()
    assert c.post(f"/api/notes/{me['id']}/{g}/send", json={"to": ["x@example.com"]}, headers=h(t)).status_code == 503


def test_build_message_structure():
    s = Settings(smtp_from="note@example.com")
    msg = mailer.build(s, "x@example.com", "제목", "글", "<p><img src=\"cid:a@note\"></p>",
                       [mailer.Attachment("a.png", "image/png", b"png", "a@note"), mailer.Attachment("b.pdf", "application/pdf", b"pdf")], "a@example.com")
    parsed = BytesParser(policy=policy.default).parsebytes(msg.as_bytes())
    assert parsed.get_content_type() == "multipart/mixed" and parsed["Reply-To"] == "a@example.com"
    types = [p.get_content_type() for p in parsed.walk()]
    assert "multipart/related" in types and "text/plain" in types and "text/html" in types
    names = [p.get_filename() for p in parsed.iter_attachments()]
    assert "b.pdf" in names
    img = [p for p in parsed.walk() if p.get_content_type() == "image/png"][0]
    assert img["Content-ID"] == "<a@note>"


def test_render_escapes():
    out = render("<t>", {"type": "doc", "content": [{"type": "heading", "attrs": {"level": 9}, "content": [{"type": "text", "text": "x"}]}]}, set())
    assert "&lt;t&gt;" in out and "<h6>x</h6>" in out


def test_render_link_card():
    card = lambda href: {"type": "doc", "content": [{"type": "linkCard", "attrs": {"href": href, "title": "<b>제목</b>", "description": "설명"}}]}
    out = render("t", card("https://e.com/x"), set())
    assert '<a href="https://e.com/x">&lt;b&gt;제목&lt;/b&gt;</a>' in out and "설명" in out
    assert "<a href" not in render("t", card("javascript:alert(1)"), set())


def test_render_format_marks():
    doc = {"type": "doc", "content": [
        {"type": "paragraph", "attrs": {"textAlign": "center"}, "content": [
            {"type": "text", "text": "a", "marks": [{"type": "textStyle", "attrs": {"color": "#e5484d"}}]},
            {"type": "text", "text": "b", "marks": [{"type": "highlight", "attrs": {"color": "red;background:url(x)"}}]},
            {"type": "text", "text": "2", "marks": [{"type": "superscript"}]}]},
        {"type": "pageBreak"}]}
    out = render("t", doc, set())
    assert "text-align:center" in out and '<span style="color:#e5484d;">a</span>' in out
    assert "url(x)" not in out and '<mark style="background:#fff3a3">b</mark>' in out
    assert "<sup>2</sup>" in out and "page-break-after:always" in out


def test_render_font_family_size():
    doc = {"type": "doc", "content": [{"type": "paragraph", "content": [
        {"type": "text", "text": "a", "marks": [{"type": "textStyle", "attrs": {"fontFamily": '"Noto Serif KR", serif', "fontSize": "24px"}}]},
        {"type": "text", "text": "b", "marks": [{"type": "textStyle", "attrs": {"fontFamily": "x;background:url(y)", "fontSize": "9999px"}}]}]}]}
    out = render("t", doc, set())
    assert "<span style=\"font-family:'Noto Serif KR', serif;font-size:24px;\">a</span>" in out
    assert "url(y)" not in out and "9999" not in out
