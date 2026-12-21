"""사진에서 위치 등 숨은 정보 지우기 (일기 공유 링크로 내보낼 때).

휴대폰 사진에는 EXIF GPS(정확한 촬영 위치)·XMP·IPTC 같은 정보가 들어 있다. 일기 링크는 로그인 없이 열리므로
내보내는 사진에서 이것들을 지운다. 그림 자체(압축된 화소)는 건드리지 않아 빠르고 화질이 그대로다.

- JPEG: Exif는 방향(Orientation) 한 칸만 남긴 새 Exif로 바꾸고(세로 사진이 눕지 않게), XMP·IPTC(APP13)·주석·
  MPF(덧붙은 미리보기 그림, 그 안에 또 GPS가 있다)와 EOI 뒤 덧붙은 데이터는 버린다. ICC(APP2)·JFIF·Adobe(APP14)는 둔다.
- PNG: 화면에 필요한 조각만 남긴다 (eXIf·tEXt·zTXt·iTXt·tIME 등은 버림).
- WebP: VP8/VP8L/VP8X/ALPH/ANIM/ANMF/ICCP만 남기고 VP8X의 EXIF·XMP 표시를 끈다.
- 그 밖의 형식(HEIC·TIFF·GIF 등)은 안전하게 지울 수 없어 None → 링크에서 내보내지 않는다.
망가진 파일도 None (지웠는지 장담할 수 없으면 보내지 않는다).
"""
from __future__ import annotations

import struct

PNG_SIG = b"\x89PNG\r\n\x1a\n"
PNG_KEEP = {b"IHDR", b"PLTE", b"IDAT", b"IEND", b"tRNS", b"gAMA", b"cHRM", b"sRGB", b"iCCP", b"sBIT", b"pHYs", b"bKGD", b"hIST",
            b"acTL", b"fcTL", b"fdAT", b"cICP", b"mDCv", b"cLLi"}
WEBP_KEEP = {b"VP8 ", b"VP8L", b"VP8X", b"ALPH", b"ANIM", b"ANMF", b"ICCP"}


def kind_of(b: bytes) -> str | None:
    if b[:3] == b"\xff\xd8\xff":
        return "image/jpeg"
    if b[:8] == PNG_SIG:
        return "image/png"
    if b[:4] == b"RIFF" and b[8:12] == b"WEBP":
        return "image/webp"
    return None


def strip(b: bytes) -> tuple[bytes, str] | None:
    """(지운 바이트, mime) 또는 None"""
    k = kind_of(b)
    try:
        if k == "image/jpeg":
            out = _jpeg(b)
        elif k == "image/png":
            out = _png(b)
        elif k == "image/webp":
            out = _webp(b)
        else:
            return None
    except (IndexError, ValueError, struct.error):
        return None
    return (out, k) if out is not None else None


# ── JPEG ────────────────────────────────────────────────────────────────────

def _orientation(exif: bytes) -> int | None:
    """'Exif\\0\\0' 뒤 TIFF에서 IFD0의 Orientation"""
    t = exif[6:]
    if t[:2] == b"MM":
        e = ">"
    elif t[:2] == b"II":
        e = "<"
    else:
        return None
    off = struct.unpack(e + "I", t[4:8])[0]
    n = struct.unpack(e + "H", t[off:off + 2])[0]
    for i in range(min(n, 500)):
        p = off + 2 + i * 12
        tag, typ, cnt = struct.unpack(e + "HHI", t[p:p + 8])
        if tag == 0x0112 and typ == 3 and cnt == 1:
            v = struct.unpack(e + "H", t[p + 8:p + 10])[0]
            return v if 1 <= v <= 8 else None
    return None


def _min_exif(orient: int) -> bytes:
    tiff = b"MM\x00\x2a\x00\x00\x00\x08" + struct.pack(">H", 1) + struct.pack(">HHIHH", 0x0112, 3, 1, orient, 0) + b"\x00\x00\x00\x00"
    return b"Exif\x00\x00" + tiff


def _seg(marker: int, payload: bytes) -> bytes:
    return bytes((0xFF, marker)) + struct.pack(">H", len(payload) + 2) + payload


def _jpeg(b: bytes) -> bytes | None:
    out = bytearray(b"\xff\xd8")
    i, n = 2, len(b)
    orient_written = False
    while i < n:
        if b[i] != 0xFF:
            return None
        while i < n and b[i] == 0xFF:  # 채움 바이트
            i += 1
        if i >= n:
            return None
        m = b[i]
        i += 1
        if m == 0xD9:  # EOI: 뒤에 붙은 것(MPF 그림 등)은 버린다
            out += b"\xff\xd9"
            return bytes(out)
        if 0xD0 <= m <= 0xD7 or m == 0x01:
            out += bytes((0xFF, m))
            continue
        if i + 2 > n:
            return None
        ln = struct.unpack(">H", b[i:i + 2])[0]
        if ln < 2 or i + ln > n:
            return None
        payload = b[i + 2:i + ln]
        i += ln
        if m == 0xE1:
            if payload[:6] == b"Exif\x00\x00" and not orient_written:
                try:
                    o = _orientation(payload)
                except (IndexError, ValueError, struct.error):
                    o = None
                if o and o != 1:
                    out += _seg(0xE1, _min_exif(o))
                orient_written = True
            continue  # Exif 원본·XMP·그 밖의 APP1은 버린다
        if m == 0xE2 and not payload.startswith(b"ICC_PROFILE\x00"):
            continue  # MPF·FlashPix 등
        if 0xE3 <= m <= 0xEF and m != 0xEE:
            continue  # APP3~APP13·APP15 (IPTC 등). APP14(Adobe)는 색 변환에 필요
        if m == 0xFE:
            continue  # 주석
        out += _seg(m, payload)
        if m == 0xDA:  # SOS: 압축 데이터는 다음 표식까지 그대로
            j = i
            while True:
                j = b.index(b"\xff", j)
                nxt = b[j + 1]
                if nxt == 0x00 or 0xD0 <= nxt <= 0xD7 or nxt == 0xFF:
                    j += 1 if nxt == 0xFF else 2
                    continue
                break
            out += b[i:j]
            i = j
    return None  # EOI 없이 끝남


# ── PNG ─────────────────────────────────────────────────────────────────────

def _png(b: bytes) -> bytes | None:
    out = bytearray(PNG_SIG)
    i = 8
    while i + 12 <= len(b):
        ln = struct.unpack(">I", b[i:i + 4])[0]
        typ = b[i + 4:i + 8]
        end = i + 12 + ln
        if end > len(b):
            return None
        if typ in PNG_KEEP:
            out += b[i:end]
        i = end
        if typ == b"IEND":
            return bytes(out)
    return None


# ── WebP ────────────────────────────────────────────────────────────────────

def _webp(b: bytes) -> bytes | None:
    size = struct.unpack("<I", b[4:8])[0]
    end = min(len(b), 8 + size)
    body = bytearray()
    i = 12
    while i + 8 <= end:
        typ = b[i:i + 4]
        ln = struct.unpack("<I", b[i + 4:i + 8])[0]
        stop = i + 8 + ln + (ln & 1)
        if i + 8 + ln > end:
            return None
        chunk = bytearray(b[i:min(stop, end)])
        if typ == b"VP8X" and ln >= 1:
            chunk[8] &= ~(0x08 | 0x04) & 0xFF  # EXIF·XMP 있음 표시 끄기
        if typ in WEBP_KEEP:
            body += chunk
        i = stop
    if not body:
        return None
    return b"RIFF" + struct.pack("<I", len(body) + 4) + b"WEBP" + bytes(body)
