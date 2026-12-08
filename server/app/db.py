"""SQLite 저장소. 파일 하나(WAL 모드)에 모든 사용자의 데이터를 둔다.

쓰기는 BEGIN IMMEDIATE로 한 번에 하나씩만 돈다. 그래서 USN(사용자별 변경 번호)을 올리는 작업이
겹치지 않는다(Postgres 판의 '사용자 행 잠금'과 같은 효과).
"""
from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

SCHEMA_VERSION = 4

SCHEMA = """
create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  email_confirmed_at integer,
  created_at integer not null
);

create table if not exists sessions (
  token_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  created_at integer not null,
  expires_at integer not null,
  last_used_at integer not null
);
create index if not exists sessions_user on sessions (user_id);

-- 메일로 보내는 일회용 링크: confirm(이메일 확인) / reset(비밀번호 재설정)
create table if not exists email_tokens (
  token_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  purpose text not null check (purpose in ('confirm', 'reset')),
  expires_at integer not null,
  used_at integer
);
create index if not exists email_tokens_user on email_tokens (user_id, purpose);

-- USN 동기화 (구현 명세 ① §7)
create table if not exists sync_accounts (
  user_id text primary key references users (id) on delete cascade,
  update_count integer not null default 0,
  full_sync_before integer not null default 0
);

create table if not exists sync_entities (
  user_id text not null references users (id) on delete cascade,
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search')),
  guid text not null,
  usn integer not null,
  data text not null,
  primary key (user_id, kind, guid)
);
create index if not exists sync_entities_user_usn on sync_entities (user_id, usn);

create table if not exists sync_expunged (
  user_id text not null references users (id) on delete cascade,
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search')),
  guid text not null,
  usn integer not null,
  primary key (user_id, kind, guid)
);
create index if not exists sync_expunged_user_usn on sync_expunged (user_id, usn);

-- 노트 공유 (구현 명세 ③ §6)
create table if not exists note_shares (
  owner_id text not null references users (id) on delete cascade,
  note_guid text not null,
  email text not null,
  permission text not null check (permission in ('read', 'modify', 'full')),
  invited_by text,
  created_at integer not null,
  primary key (owner_id, note_guid, email)
);
create index if not exists note_shares_email on note_shares (email);

create table if not exists note_links (
  token text primary key,
  owner_id text not null references users (id) on delete cascade,
  note_guid text not null,
  permission text not null check (permission in ('view', 'edit')),
  created_at integer not null,
  unique (owner_id, note_guid)
);

-- 노트북 공유: 노트북 안의 모든 노트(나중에 넣은 것 포함)를 같은 권한으로
create table if not exists notebook_shares (
  owner_id text not null references users (id) on delete cascade,
  notebook_guid text not null,
  email text not null,
  permission text not null check (permission in ('read', 'modify', 'full')),
  invited_by text,
  created_at integer not null,
  primary key (owner_id, notebook_guid, email)
);
create index if not exists notebook_shares_email on notebook_shares (email);

-- 노트 기록: 고치기 전 내용을 남긴다 (history.py). data는 그 시점 노트 JSON 전체
create table if not exists note_versions (
  id integer primary key autoincrement,
  user_id text not null references users (id) on delete cascade,
  note_guid text not null,
  usn integer not null,
  saved_at integer not null,
  updated integer,
  title text not null,
  content_length integer not null,
  data text not null
);
create index if not exists note_versions_note on note_versions (user_id, note_guid, saved_at);

-- 첨부 파일 (내용은 디스크 files/<user>/<hash 앞 2자>/<hash>, 여기는 목록만)
create table if not exists files (
  user_id text not null references users (id) on delete cascade,
  hash text not null,
  size integer not null,
  mime text not null,
  created_at integer not null,
  primary key (user_id, hash)
);
"""


def connect(path: Path) -> sqlite3.Connection:
    if str(path) != ":memory:":
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), isolation_level=None, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("pragma foreign_keys = on")
    conn.execute("pragma busy_timeout = 30000")
    conn.execute("pragma synchronous = normal")
    return conn


def init(path: Path) -> None:
    conn = connect(path)
    try:
        conn.execute("pragma journal_mode = wal")
        conn.executescript(SCHEMA)
        conn.execute(f"pragma user_version = {SCHEMA_VERSION}")
    finally:
        conn.close()


@contextmanager
def write(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """쓰기 트랜잭션. 시작할 때 쓰기 잠금을 잡아 다른 쓰기와 겹치지 않게 한다."""
    conn.execute("begin immediate")
    try:
        yield conn
    except BaseException:
        conn.execute("rollback")
        raise
    else:
        conn.execute("commit")


@contextmanager
def read(conn: sqlite3.Connection) -> Iterator[sqlite3.Connection]:
    """읽기 트랜잭션 (여러 쿼리가 같은 시점을 보도록)"""
    conn.execute("begin")
    try:
        yield conn
    finally:
        conn.execute("commit")
