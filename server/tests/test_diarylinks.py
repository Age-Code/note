import hashlib
import io
import struct
import uuid
import zlib

import pytest

from app import diarylinks
from test_auth import h, signup
from test_files import confirmed


def md5(b: bytes) -> str:
    return hashlib.md5(b).hexdigest()


def _chunk(typ: bytes, data: bytes) -> bytes:
    return struct.pack(">I", len(data)) + typ + data + struct.pack(">I", zlib.crc32(typ + data))


def png(note: str) -> bytes:
    """1×1 PNG + 글 조각 (조각이 달라 해시가 다르다)"""
    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"tEXt", b"Comment\x00" + note.encode()) + _chunk(b"IDAT", zlib.compress(b"\x00\xff\x00\x00")) + _chunk(b"IEND", b"")


def put(c, t, entity, expected=0):
    r = c.put(f"/api/sync/{'tag' if 'parentGuid' in entity else 'note'}/{entity['guid']}", json={"entity": entity, "expectedUsn": expected}, headers=h(t))
    assert r.status_code == 200 and r.json()["ok"], r.text
    return r.json()["usn"]


def diary_note(guid, when, img=None, **extra):
    content = {"type": "doc", "content": [{"type": "paragraph", "content": [{"type": "text", "text": "바다"}]}]}
    if img:
        content["content"].append({"type": "image", "attrs": {"hash": img, "mime": "image/png"}})
    return {"guid": guid, "title": "", "content": content, "active": True, "tagGuids": extra.pop("tags", []),
            "diary": {"occurredAt": when, "placeName": "포항", "lat": 36.0, "lng": 129.3, "people": ["아내"], **extra}}


def test_links_flow(client):
    diarylinks.wrong_password.reset()
    t = signup(client)["token"]
    other = signup(client, "b@example.com")["token"]
    img, secret_img = png("one"), png("secret")
    for data in (img, secret_img):
        assert client.put(f"/api/files/{md5(data)}", content=data, headers={**h(t), "content-type": "image/png"}).status_code == 200
    tag = str(uuid.uuid4())
    put(client, t, {"guid": tag, "name": "여행", "parentGuid": None})
    a, b, plain, hidden = (str(uuid.uuid4()) for _ in range(4))
    put(client, t, diary_note(a, 2000, md5(img), tags=[tag]))
    put(client, t, diary_note(b, 1000))
    put(client, t, {"guid": plain, "title": "보통 노트", "content": {}, "active": True})
    put(client, t, diary_note(hidden, 3000, md5(secret_img)))

    # 일기만, 내 것만
    assert client.post("/api/diary/links", json={"guids": [plain]}, headers=h(t)).status_code == 422
    assert client.post("/api/diary/links", json={"guids": [a]}, headers=h(other)).status_code == 422
    r = client.post("/api/diary/links", json={"title": "제주 여행", "guids": [a, b, plain]}, headers=h(t))
    assert r.json()["count"] == 2
    token = r.json()["token"]

    # 로그인 없이 열기: 날짜순, 태그 이름, 좌표
    got = client.post(f"/api/public/diary/{token}", json={}).json()
    assert got["title"] == "제주 여행" and got["key"] == ""
    assert [e["guid"] for e in got["entries"]] == [b, a]
    assert got["entries"][1]["tags"] == ["여행"] and got["entries"][1]["diary"]["lat"] == 36.0
    # 사진: 링크에 든 일기의 것만
    got_img = client.get(f"/api/public/diary/{token}/files/{md5(img)}")
    assert got_img.status_code == 200 and got_img.content.startswith(b"\x89PNG") and b"tEXt" not in got_img.content
    assert client.get(f"/api/public/diary/{token}/files/{md5(secret_img)}").status_code == 404

    # 비밀번호 + 위치 숨기기
    r = client.post("/api/diary/links", json={"guids": [a], "password": "바다2026", "hideLocation": True}, headers=h(t))
    pt = r.json()["token"]
    assert client.post(f"/api/public/diary/{pt}", json={}).status_code == 401
    assert client.post(f"/api/public/diary/{pt}", json={"password": "틀림"}).status_code == 401
    ok = client.post(f"/api/public/diary/{pt}", json={"password": "바다2026"}).json()
    assert "lat" not in ok["entries"][0]["diary"] and ok["entries"][0]["diary"]["placeName"] == "포항"
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}").status_code == 403
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}", params={"k": "0" * 32}).status_code == 403
    assert client.get(f"/api/public/diary/{pt}/files/{md5(img)}", params={"k": ok["key"]}).content == got_img.content

    # 목록·휴지통·끄기
    links = client.get("/api/diary/links", headers=h(t)).json()["links"]
    assert {l["token"] for l in links} == {token, pt} and next(l for l in links if l["token"] == pt)["password"] is True
    assert client.get("/api/diary/links", headers=h(other)).json()["links"] == []
    assert client.delete(f"/api/diary/links/{token}", headers=h(other)).status_code == 404
    trashed = diary_note(a, 2000, md5(img))
    trashed["active"] = False
    put(client, t, trashed, expected=_usn(client, t, a))
    assert [e["guid"] for e in client.post(f"/api/public/diary/{token}", json={}).json()["entries"]] == [b]
    assert client.post(f"/api/public/diary/{pt}", json={"password": "바다2026"}).status_code == 404
    assert client.delete(f"/api/diary/links/{token}", headers=h(t)).json() == {"ok": True}
    assert client.post(f"/api/public/diary/{token}", json={}).status_code == 404


def _usn(client, t, guid):
    items = client.get("/api/sync/chunk", params={"afterUsn": 0, "maxEntries": 500}, headers=h(t)).json()["items"]
    return next(i["entity"]["usn"] for i in items if i["entity"]["guid"] == guid)


def test_password_attempts_limited(client):
    diarylinks.wrong_password.reset()
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 1))
    tok = client.post("/api/diary/links", json={"guids": [g], "password": "pw"}, headers=h(t)).json()["token"]
    for _ in range(20):
        assert client.post(f"/api/public/diary/{tok}", json={"password": "x"}).status_code == 401
    assert client.post(f"/api/public/diary/{tok}", json={"password": "pw"}).status_code == 429


def test_expired_link(client, monkeypatch):
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 1))
    tok = client.post("/api/diary/links", json={"guids": [g], "expiresDays": 1}, headers=h(t)).json()["token"]
    assert client.post(f"/api/public/diary/{tok}", json={}).status_code == 200
    real = diarylinks.now_ms
    monkeypatch.setattr(diarylinks, "now_ms", lambda: real() + 2 * 86400_000)
    assert client.post(f"/api/public/diary/{tok}", json={}).status_code == 404


def test_shared_note_shows_diary_without_coords(client):
    """나와 공유된 일기·노트 링크에는 일기 칸(날짜·장소·날씨·사람)만, 좌표·사진 위치는 빼고 보낸다"""
    a = confirmed(client, "a@example.com")
    t, uid = a["token"], a["user"]["id"]
    tb = confirmed(client, "b@example.com")["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 5000, photos={"h": {"lat": 1.0, "lng": 2.0}}, weather={"code": 0, "tempC": 5}))
    assert client.put(f"/api/notes/{uid}/{g}/share/people", json={"email": "b@example.com", "permission": "read"}, headers=h(t)).status_code == 200
    want = {"occurredAt": 5000, "placeName": "포항", "people": ["아내"], "weather": {"code": 0, "tempC": 5}}
    assert client.get(f"/api/notes/{uid}/{g}", headers=h(tb)).json()["note"]["diary"] == want
    token = client.put(f"/api/notes/{uid}/{g}/share/link", json={"permission": "view"}, headers=h(t)).json()["token"]
    assert client.get(f"/api/public/{token}").json()["note"]["diary"] == want
    # 보통 노트엔 일기 칸이 없다
    p = str(uuid.uuid4())
    put(client, t, {"guid": p, "title": "보통", "content": {}, "active": True})
    tok2 = client.put(f"/api/notes/{uid}/{p}/share/link", json={"permission": "view"}, headers=h(t)).json()["token"]
    assert "diary" not in client.get(f"/api/public/{tok2}").json()["note"]


def _gps_jpeg(orientation=6):
    """GPS·방향이 든 진짜 JPEG (Pillow로 만든다) + XMP·덧붙은 데이터"""
    Image = pytest.importorskip("PIL.Image")
    im = Image.new("RGB", (40, 20), (200, 80, 30))
    ex = Image.Exif()
    ex[0x0112] = orientation
    ex[0x8825] = {1: "N", 2: (36.0, 3.0, 22.68), 3: "E", 4: (129.0, 22.0, 42.24)}
    buf = io.BytesIO()
    im.save(buf, "JPEG", exif=ex.tobytes())
    b = buf.getvalue()
    xmp = b"http://ns.adobe.com/xap/1.0/\x00<x:xmpmeta><exif:GPSLatitude>36,3.378N</exif:GPSLatitude></x:xmpmeta>"
    b = b[:2] + b"\xff\xe1" + struct.pack(">H", len(xmp) + 2) + xmp + b[2:]
    return b + b"\xff\xd8MPF-preview-with-GPS"


def test_strip_location_from_photos():
    from PIL import Image
    from app import imgmeta
    src = _gps_jpeg()
    assert Image.open(io.BytesIO(src)).getexif().get_ifd(0x8825)  # 원본엔 GPS가 있다
    out, mime = imgmeta.strip(src)
    assert mime == "image/jpeg" and out.endswith(b"\xff\xd9")
    im = Image.open(io.BytesIO(out))
    ex = im.getexif()
    assert not ex.get_ifd(0x8825) and 0x8825 not in ex and ex.get(0x0112) == 6
    assert b"GPS" not in out and b"xmpmeta" not in out and b"MPF" not in out
    im.load()
    assert im.size == (40, 20)
    # 방향이 기본값이면 Exif 자체가 없다
    out1, _ = imgmeta.strip(_gps_jpeg(1))
    assert b"Exif" not in out1
    # PNG eXIf·글 조각, WebP EXIF·XMP
    p = png("GPS 36.06")
    p = p[:-12] + _chunk(b"eXIf", b"MM\x00*GPS") + p[-12:]
    po, _ = imgmeta.strip(p)
    assert b"eXIf" not in po and b"tEXt" not in po and Image.open(io.BytesIO(po)).size == (1, 1)
    wb = io.BytesIO()
    ex = Image.Exif()
    ex[0x8825] = {1: "N", 2: (36.0, 3.0, 22.68)}
    Image.new("RGB", (8, 8)).save(wb, "WEBP", exif=ex.tobytes(), xmp=b"<x:xmpmeta>GPS</x:xmpmeta>")
    wo, wm = imgmeta.strip(wb.getvalue())
    assert wm == "image/webp" and b"EXIF" not in wo and b"XMP " not in wo and b"GPS" not in wo
    assert Image.open(io.BytesIO(wo)).size == (8, 8)
    # 지울 수 없는 형식·망가진 파일은 보내지 않는다
    assert imgmeta.strip(b"\x00\x00\x00\x18ftypheic....") is None
    assert imgmeta.strip(src[:200]) is None
    assert imgmeta.strip(b"%PDF-1.4") is None


def test_link_photos_have_no_location_and_are_cached(client, monkeypatch):
    diarylinks.link_refs.clear()
    t = signup(client)["token"]
    jpg = _gps_jpeg()
    assert client.put(f"/api/files/{md5(jpg)}", content=jpg, headers={**h(t), "content-type": "image/jpeg"}).status_code == 200
    pdf = b"%PDF-1.4 secret"
    assert client.put(f"/api/files/{md5(pdf)}", content=pdf, headers={**h(t), "content-type": "application/pdf"}).status_code == 200
    g = str(uuid.uuid4())
    note = diary_note(g, 1, md5(jpg))
    note["content"]["content"].append({"type": "attachment", "attrs": {"hash": md5(pdf), "mime": "application/pdf"}})
    put(client, t, note)
    for hide in (False, True):
        tok = client.post("/api/diary/links", json={"guids": [g], "hideLocation": hide}, headers=h(t)).json()["token"]
        r = client.get(f"/api/public/diary/{tok}/files/{md5(jpg)}")
        assert r.status_code == 200 and r.headers["content-type"] == "image/jpeg"
        assert b"GPS" not in r.content and b"xmpmeta" not in r.content
        assert client.get(f"/api/public/diary/{tok}/files/{md5(pdf)}").status_code == 415
    # 사진마다 일기를 다시 풀지 않는다: 주인이 고치기 전까지는 한 번만 센다
    calls = []
    real = diarylinks._diaries
    monkeypatch.setattr(diarylinks, "_diaries", lambda *a: calls.append(1) or real(*a))
    diarylinks.link_refs.clear()
    for _ in range(5):
        assert client.get(f"/api/public/diary/{tok}/files/{md5(jpg)}").status_code == 200
    assert len(calls) == 1
    # 일기를 휴지통에 넣으면 바로 빠진다
    note["active"] = False
    put(client, t, note, expected=_usn(client, t, g))
    assert client.get(f"/api/public/diary/{tok}/files/{md5(jpg)}").status_code == 404


def test_public_opens_rate_limited(client, monkeypatch):
    diarylinks.open_limit.reset()
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    put(client, t, diary_note(g, 1))
    tok = client.post("/api/diary/links", json={"guids": [g]}, headers=h(t)).json()["token"]
    monkeypatch.setattr(diarylinks.open_limit, "limit", 3)
    codes = [client.post(f"/api/public/diary/{tok}", json={}).status_code for _ in range(5)]
    assert codes[:3] == [200, 200, 200] and codes[3:] == [429, 429]


def test_link_sends_only_photos_in_body(client):
    t = signup(client)["token"]
    g = str(uuid.uuid4())
    kept, gone = "a" * 32, "b" * 32
    put(client, t, diary_note(g, 1, kept, photos={kept: {"t": 1, "lat": 36.0, "lng": 129.0}, gone: {"t": 2, "lat": 37.5, "lng": 127.0}}))
    tok = client.post("/api/diary/links", json={"guids": [g]}, headers=h(t)).json()["token"]
    got = client.post(f"/api/public/diary/{tok}", json={}).json()["entries"][0]["diary"]
    assert got["photos"] == {kept: {"t": 1, "lat": 36.0, "lng": 129.0}}
