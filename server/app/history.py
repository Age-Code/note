"""노트 기록 (구현 명세 ① Note history 대응)

서버에 있는 노트를 덮어쓸 때(내 기기 동기화, 공유받은 사람·링크 편집) 덮어쓰기 전 내용을 note_versions에 남긴다.
- 제목·본문이 그대로면(노트북 이동, 태그, 휴지통 등) 남기지 않는다.
- 같은 노트는 version_minutes 간격으로 한 번만 남긴다 (자동 저장마다 쌓이지 않게).
- 노트마다 최근 version_keep개만 두고, 노트를 영구 삭제하면 함께 지운다.
되돌리기는 화면이 그 버전의 제목·본문으로 평소처럼 저장하는 것이라, 되돌리기 직전 내용도 다시 기록에 남는다.
"""
from __future__ import annotations

import json
import sqlite3
from typing import Any

from .config import Settings
from .security import now_ms


def _blank(d: dict[str, Any]) -> bool:
    return not (d.get("title") or "").strip() and not (d.get("contentText") or "").strip() and not d.get("resources")


def record(c: sqlite3.Connection, s: Settings, user_id: str, guid: str, old_data: str, old_usn: int, new: dict[str, Any]) -> bool:
    """쓰기 트랜잭션 안에서, 노트를 덮어쓰기 직전에 부른다. 남겼으면 True."""
    if s.version_keep <= 0:
        return False
    # 간격 안이면 남기지 않으므로 옛 노트(수 MB일 수 있음)를 풀기 전에 먼저 본다 (자동 저장마다 도는 길)
    now = now_ms()
    last = c.execute("select max(saved_at) from note_versions where user_id = ? and note_guid = ?", (user_id, guid)).fetchone()[0]
    if last is not None and now - last < s.version_minutes * 60_000:
        return False
    old = json.loads(old_data)
    if old.get("title") == new.get("title") and old.get("content") == new.get("content"):
        return False
    if _blank(old):
        return False  # 막 만든 빈 노트는 남길 것이 없다
    c.execute(
        "insert into note_versions (user_id, note_guid, usn, saved_at, updated, title, content_length, data) values (?, ?, ?, ?, ?, ?, ?, ?)",
        (user_id, guid, old_usn, now, old.get("updated"), old.get("title") or "", int(old.get("contentLength") or 0), old_data),
    )
    c.execute(
        """delete from note_versions where user_id = ?1 and note_guid = ?2 and id not in (
             select id from note_versions where user_id = ?1 and note_guid = ?2 order by saved_at desc, id desc limit ?3)""",
        (user_id, guid, s.version_keep),
    )
    return True


def forget(c: sqlite3.Connection, user_id: str, guid: str) -> None:
    c.execute("delete from note_versions where user_id = ? and note_guid = ?", (user_id, guid))


def version_refs(c: sqlite3.Connection, user_id: str) -> list[str]:
    """첨부 정리(gc) 때 이전 버전이 가리키는 파일도 남기도록"""
    return [r[0] for r in c.execute("select data from note_versions where user_id = ?", (user_id,))]
