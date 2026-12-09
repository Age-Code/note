"""사용자가 넣은 주소(직접 주소 AI 서버·받아쓰기·임베딩)로 나가는 요청.

사용자가 정한 주소로 서버가 요청을 보내므로, 그대로 두면 집 안 공유기·라즈베리파이의 다른 서비스 같은
내부 주소를 두드리는 데 쓰일 수 있다(SSRF). 그래서:
- https만 (관리자가 허용 목록에 넣은 주소만 http 가능)
- 이름을 먼저 풀어 모든 IP가 공인 주소인지 본다. 내부·루프백·링크로컬·멀티캐스트는 막는다
  (관리자가 NOTE_AI_URL_ALLOWLIST에 넣은 이름·대역만 예외 — 집 안 Ollama 등)
- 푼 IP 그대로 접속한다(검사한 뒤 DNS 답이 바뀌는 rebinding 막기). 인증서·SNI는 원래 이름으로 확인
- 넘겨주기(redirect)는 따라가지 않는다
"""
from __future__ import annotations

import http.client
import ipaddress
import socket
import ssl
import urllib.parse
from dataclasses import dataclass

MAX_RESPONSE = 8 * 1024 * 1024


class Blocked(Exception):
    """주소가 허용되지 않음 (사용자에게 보여 줄 말)"""


class NetError(Exception):
    """연결 실패 (사용자에게 보여 줄 말)"""


@dataclass
class Target:
    scheme: str
    host: str
    port: int
    ip: str
    base_path: str


def _allow_entries(allowlist: str) -> tuple[set[str], list[ipaddress._BaseNetwork]]:
    names: set[str] = set()
    nets: list[ipaddress._BaseNetwork] = []
    for raw in allowlist.split(","):
        e = raw.strip().lower()
        if not e:
            continue
        try:
            nets.append(ipaddress.ip_network(e, strict=False))
        except ValueError:
            names.add(e)
    return names, nets


def check_url(url: str, allowlist: str = "") -> Target:
    """주소를 검사하고 접속할 IP를 정한다. 문제가 있으면 Blocked."""
    try:
        u = urllib.parse.urlsplit(url.strip())
    except ValueError:
        raise Blocked("주소 형식이 올바르지 않습니다.") from None
    if u.scheme not in ("https", "http") or not u.hostname:
        raise Blocked("https:// 로 시작하는 주소를 넣어 주세요.")
    if u.username or u.password or u.query or u.fragment:
        raise Blocked("주소에 아이디·비밀번호·? 뒤 값은 넣을 수 없습니다. 키는 키 칸에 넣어 주세요.")
    host = u.hostname.lower().rstrip(".")
    try:
        port = u.port or (443 if u.scheme == "https" else 80)
    except ValueError:
        raise Blocked("포트 번호가 올바르지 않습니다.") from None
    names, nets = _allow_entries(allowlist)
    name_ok = host in names
    try:
        infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    except (socket.gaierror, UnicodeError):
        raise Blocked(f"'{host}' 주소를 찾지 못했습니다.") from None
    if not infos:
        raise Blocked(f"'{host}' 주소를 찾지 못했습니다.")
    allowed_private = name_ok
    for info in infos:
        ip = ipaddress.ip_address(info[4][0])
        if ip.version == 6 and ip.ipv4_mapped:
            ip = ip.ipv4_mapped
        in_net = any(ip in n for n in nets)
        if in_net:
            allowed_private = True
            continue
        if name_ok:
            continue
        if not ip.is_global or ip.is_multicast or ip.is_reserved:
            raise Blocked("내부 주소(집 안 네트워크·이 서버 자신 등)는 쓸 수 없습니다. 서버 관리자가 NOTE_AI_URL_ALLOWLIST에 넣어야 합니다.")
    if u.scheme == "http" and not allowed_private:
        raise Blocked("https:// 주소만 쓸 수 있습니다. (http는 서버 관리자가 허용 목록에 넣은 주소만)")
    ip = infos[0][4][0]
    return Target(u.scheme, host, port, ip, u.path.rstrip("/"))


class _PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, ip: str, host: str, port: int, timeout: float):
        super().__init__(host, port, timeout=timeout, context=ssl.create_default_context())
        self._ip = ip

    def connect(self):
        sock = socket.create_connection((self._ip, self.port), self.timeout)
        self.sock = self._context.wrap_socket(sock, server_hostname=self.host)


def request(method: str, base_url: str, path: str, *, headers: dict[str, str], body: bytes | None = None, timeout: float = 120.0, allowlist: str = "") -> tuple[int, bytes]:
    """base_url(검사함) + path로 요청. 넘겨주기는 따라가지 않고 그 응답 코드를 그대로 돌려준다."""
    t = check_url(base_url, allowlist)
    if t.scheme == "https":
        conn: http.client.HTTPConnection = _PinnedHTTPS(t.ip, t.host, t.port, timeout)
    else:
        conn = http.client.HTTPConnection(t.ip, t.port, timeout=timeout)
    host_header = t.host if t.port in (80, 443) else f"{t.host}:{t.port}"
    if ":" in t.host and not t.host.startswith("["):
        host_header = f"[{t.host}]" if t.port in (80, 443) else f"[{t.host}]:{t.port}"
    h = {"Host": host_header, "User-Agent": "note-server", "Accept": "application/json", **headers}
    try:
        conn.request(method, t.base_path + path, body=body, headers=h)
        r = conn.getresponse()
        data = r.read(MAX_RESPONSE + 1)
        if len(data) > MAX_RESPONSE:
            raise NetError("AI 서버의 답이 너무 큽니다.")
        return r.status, data
    except ssl.SSLError:
        raise NetError("AI 서버의 인증서를 확인하지 못했습니다.") from None
    except (OSError, http.client.HTTPException):
        raise NetError("AI 서버에 연결하지 못했습니다. 주소와 이 서버의 인터넷 연결을 확인하세요.") from None
    finally:
        conn.close()


def multipart(fields: dict[str, str], file_field: str, filename: str, data: bytes, mime: str) -> tuple[bytes, str]:
    boundary = "note" + ssl.RAND_bytes(12).hex()
    parts: list[bytes] = []
    for k, v in fields.items():
        parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'.encode())
    parts.append(f'--{boundary}\r\nContent-Disposition: form-data; name="{file_field}"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n'.encode())
    parts.append(data)
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"
