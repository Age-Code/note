"""링크 미리보기 카드: 주소의 제목·설명·대표 그림을 읽어 준다 (편집기의 '링크 카드').

남의 서버 대신 요청을 보내는 기능이라 내부망을 찌르는 데 쓰이지 않게 막는다(SSRF):
- http/https, 포트 80·443만
- 이름을 직접 풀어 사설·루프백·링크로컬·멀티캐스트 주소면 거절하고, 푼 그 주소로 바로 접속(DNS 바꿔치기 방지)
- 넘겨주기(redirect)는 3번까지, 매번 다시 검사. 응답은 512KB까지만, 8초 제한
GET /api/link-preview?url=…  → {url, title, description, image, site}
"""
from __future__ import annotations

import html
import http.client
import ipaddress
import re
import socket
import ssl
import threading
import time
import urllib.parse

from fastapi import APIRouter, Depends, HTTPException

from .deps import RateLimiter, User, current_user

router = APIRouter(prefix="/api")
limit = RateLimiter(120, 60 * 60)
MAX_BYTES = 512 * 1024
TIMEOUT = 8
# 한 번 미리보기에 쓰는 전체 시간 (넘겨주기 포함). 소켓 시간 제한은 받을 때마다 다시 세므로,
# 한 바이트씩 흘려 보내는 페이지가 작업자 하나를 오래 붙잡지 못하게 따로 둔다
DEADLINE = 15
UA = "Mozilla/5.0 (compatible; note-link-preview/1.0)"
_cache: dict[str, tuple[float, dict]] = {}
_lock = threading.Lock()


class Blocked(Exception):
    pass


def _public_ip(host: str, port: int) -> str:
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except socket.gaierror:
        raise Blocked("주소를 찾지 못했습니다.") from None
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        if not ip.is_global or ip.is_multicast:
            raise Blocked("내부 주소는 미리 볼 수 없습니다.")
    return infos[0][4][0]


class _HTTPSConn(http.client.HTTPSConnection):
    """푼 IP로 접속하되 인증서·SNI는 원래 이름으로"""

    def __init__(self, ip: str, host: str, port: int):
        super().__init__(host, port, timeout=TIMEOUT, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def _read(r: http.client.HTTPResponse, conn: http.client.HTTPConnection, deadline: float) -> bytes:
    """MAX_BYTES까지, 전체 시간 안에서만 읽는다"""
    buf = bytearray()
    while len(buf) < MAX_BYTES:
        left = deadline - time.monotonic()
        if left <= 0:
            raise Blocked("페이지가 너무 늦게 답했습니다.")
        if conn.sock is not None:
            conn.sock.settimeout(min(TIMEOUT, left))
        chunk = r.read1(min(65536, MAX_BYTES - len(buf)))
        if not chunk:
            break
        buf += chunk
    return bytes(buf)


def fetch(url: str) -> tuple[str, str]:
    """(최종 주소, html 앞부분)"""
    deadline = time.monotonic() + DEADLINE
    for _ in range(4):
        if time.monotonic() > deadline:
            raise Blocked("페이지가 너무 늦게 답했습니다.")
        u = urllib.parse.urlsplit(url)
        if u.scheme not in ("http", "https") or not u.hostname or u.username or u.password:
            raise Blocked("http·https 주소만 됩니다.")
        port = u.port or (443 if u.scheme == "https" else 80)
        if port not in (80, 443):
            raise Blocked("이 포트는 열 수 없습니다.")
        ip = _public_ip(u.hostname, port)
        conn = _HTTPSConn(ip, u.hostname, port) if u.scheme == "https" else http.client.HTTPConnection(ip, port, timeout=TIMEOUT)
        path = (u.path or "/") + (f"?{u.query}" if u.query else "")
        try:
            conn.request("GET", path, headers={"Host": u.netloc.split("@")[-1], "User-Agent": UA, "Accept": "text/html,application/xhtml+xml", "Accept-Language": "ko,en;q=0.8"})
            r = conn.getresponse()
            if r.status in (301, 302, 303, 307, 308) and r.getheader("location"):
                url = urllib.parse.urljoin(url, r.getheader("location"))
                continue
            if r.status >= 400:
                raise Blocked(f"페이지가 {r.status}로 답했습니다.")
            ctype = (r.getheader("content-type") or "").lower()
            if "html" not in ctype:
                return url, ""
            raw = _read(r, conn, deadline)
            charset = re.search(r"charset=([\w-]+)", ctype)
            try:
                text = raw.decode(charset.group(1) if charset else "utf-8", "replace")
            except LookupError:
                text = raw.decode("utf-8", "replace")
            return url, text
        except (OSError, http.client.HTTPException) as e:
            raise Blocked("페이지를 열지 못했습니다.") from e
        finally:
            conn.close()
    raise Blocked("넘겨주기가 너무 많습니다.")


def _meta(doc: str, *names: str) -> str:
    for n in names:
        for pat in (
            rf'<meta[^>]+(?:property|name)=["\']{re.escape(n)}["\'][^>]*content=["\']([^"\']*)["\']',
            rf'<meta[^>]+content=["\']([^"\']*)["\'][^>]*(?:property|name)=["\']{re.escape(n)}["\']',
        ):
            m = re.search(pat, doc, re.I)
            if m and m.group(1).strip():
                return html.unescape(m.group(1).strip())
    return ""


def parse(url: str, doc: str) -> dict:
    head = doc[: 200_000]
    title = _meta(head, "og:title", "twitter:title")
    if not title:
        m = re.search(r"<title[^>]*>(.*?)</title>", head, re.I | re.S)
        title = html.unescape(re.sub(r"\s+", " ", m.group(1))).strip() if m else ""
    desc = _meta(head, "og:description", "twitter:description", "description")
    image = _meta(head, "og:image", "og:image:url", "twitter:image")
    if image:
        image = urllib.parse.urljoin(url, image)
        if not image.startswith("https://"):
            image = ""  # 노트에는 https 그림만
    site = _meta(head, "og:site_name") or (urllib.parse.urlsplit(url).hostname or "").removeprefix("www.")
    return {"url": url, "title": title[:300], "description": desc[:500], "image": image[:1000], "site": site[:100]}


@router.get("/link-preview")
def link_preview(url: str, user: User = Depends(current_user)):
    if len(url) > 2000:
        raise HTTPException(422, "주소가 너무 깁니다.")
    now = time.time()
    with _lock:
        hit = _cache.get(url)
        if hit and hit[0] > now:
            return hit[1]
    limit.check(user.id)
    try:
        final, doc = fetch(url)
    except Blocked as e:
        raise HTTPException(422, str(e)) from None
    out = parse(final, doc)
    if not out["title"]:
        out["title"] = out["site"] or final
    with _lock:
        if len(_cache) > 500:
            _cache.clear()
        _cache[url] = (now + 3600, out)
    return out
