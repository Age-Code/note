"""메일 보내기. SMTP 설정이 없으면 서버 로그에 내용을 남긴다(관리자가 링크를 직접 전달할 수 있게)."""
from __future__ import annotations

import json
import logging
import smtplib
import ssl
import threading
from dataclasses import dataclass
from email.message import EmailMessage

from .config import Settings

log = logging.getLogger("note.mail")
_lock = threading.Lock()


def configured(s: Settings) -> bool:
    return bool(s.smtp_host)


@dataclass
class Attachment:
    name: str
    mime: str
    data: bytes
    cid: str | None = None  # 있으면 HTML 본문 안에 그림으로 넣는다(cid:…)


def send(
    s: Settings,
    to: str,
    subject: str,
    body: str,
    html: str | None = None,
    attachments: list[Attachment] | None = None,
    reply_to: str | None = None,
) -> None:
    # 제목에는 노트 제목처럼 남이 정한 글이 들어간다. 줄바꿈이 있으면 머리글이 깨지거나(메일 머리글 끼워 넣기) 오류가 나므로 공백으로
    subject = " ".join(subject.splitlines())[:200]
    if s.mail_outbox:
        with _lock, open(s.mail_outbox, "a", encoding="utf-8") as f:
            rec: dict = {"to": to, "subject": subject, "body": body}
            if html is not None:
                rec["html"] = html
            if attachments:
                rec["attachments"] = [{"name": a.name, "mime": a.mime, "size": len(a.data), "cid": a.cid} for a in attachments]
            if reply_to:
                rec["replyTo"] = reply_to
            f.write(json.dumps(rec, ensure_ascii=False) + "\n")
    if not configured(s):
        log.warning("메일 서버(SMTP)가 설정되지 않아 메일 대신 로그에 남깁니다.\n받는 사람: %s\n제목: %s\n%s", to, subject, body)
        return
    msg = build(s, to, subject, body, html, attachments, reply_to)

    def _send() -> None:
        try:
            if s.smtp_security == "ssl":
                with smtplib.SMTP_SSL(s.smtp_host, s.smtp_port, context=ssl.create_default_context(), timeout=20) as c:
                    _login_and_send(c, s, msg)
            else:
                with smtplib.SMTP(s.smtp_host, s.smtp_port, timeout=20) as c:
                    if s.smtp_security == "starttls":
                        c.starttls(context=ssl.create_default_context())
                    _login_and_send(c, s, msg)
        except Exception:  # 메일 실패가 요청 자체를 실패시키지 않게
            log.exception("메일을 보내지 못했습니다 (받는 사람 %s)", to)

    # 응답을 늦추지 않도록 따로 보낸다
    threading.Thread(target=_send, daemon=True).start()


def _login_and_send(c: smtplib.SMTP, s: Settings, msg: EmailMessage) -> None:
    if s.smtp_user:
        c.login(s.smtp_user, s.smtp_password)
    c.send_message(msg)


def build(
    s: Settings,
    to: str,
    subject: str,
    body: str,
    html: str | None = None,
    attachments: list[Attachment] | None = None,
    reply_to: str | None = None,
) -> EmailMessage:
    msg = EmailMessage()
    msg["From"] = s.smtp_from
    msg["To"] = to
    msg["Subject"] = subject
    if reply_to:
        msg["Reply-To"] = reply_to
    msg.set_content(body)
    if html is not None:
        msg.add_alternative(html, subtype="html")
        alt = msg.get_payload()[-1]
        for a in attachments or []:
            if a.cid:
                main, _, sub = a.mime.partition("/")
                alt.add_related(a.data, maintype=main, subtype=sub or "octet-stream", cid=f"<{a.cid}>", filename=a.name)
    for a in attachments or []:
        if not a.cid:
            main, _, sub = a.mime.partition("/")
            msg.add_attachment(a.data, maintype=main or "application", subtype=sub or "octet-stream", filename=a.name)
    return msg
