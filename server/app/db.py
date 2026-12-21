"""SQLite 저장소. 파일 하나(WAL 모드)에 모든 사용자의 데이터를 둔다.

쓰기는 BEGIN IMMEDIATE로 한 번에 하나씩만 돈다. 그래서 USN(사용자별 변경 번호)을 올리는 작업이
겹치지 않는다(Postgres 판의 '사용자 행 잠금'과 같은 효과).
"""
from __future__ import annotations

import json
import logging
import math
import re
import sqlite3
import threading
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator

log = logging.getLogger("note")

SCHEMA_VERSION = 22
ALL_KINDS = ("note", "notebook", "tag", "search", "task", "event", "template", "pref")

SCHEMA = """
-- 2단계 인증 (twofa.py). enabled_at이 비면 설정 중. recovery는 복구 코드 sha256 목록(JSON)
create table if not exists user_totp (
  user_id text primary key references users (id) on delete cascade,
  secret text not null,
  enabled_at integer,
  recovery text not null default '[]',
  last_step integer
);
-- 로그인 2단계 표 (5분)
create table if not exists twofa_tickets (
  ticket_hash text primary key,
  user_id text not null references users (id) on delete cascade,
  expires_at integer not null,
  tries integer not null default 0
);
create table if not exists users (
  id text primary key,
  email text not null unique,
  password_hash text not null,
  email_confirmed_at integer,
  created_at integer not null,
  -- Google 로그인으로 연결한 계정의 Google 사용자 번호(sub). 비밀번호 없이 Google로만 만든 계정은 password_hash가 '!'
  google_sub text
);
create unique index if not exists users_google on users (google_sub) where google_sub is not null;

-- Google 로그인 진행 중 상태 (10분). state·PKCE verifier는 서버에만 둔다.
-- app_hash가 있으면 데스크톱·휴대폰 앱이 시작한 로그인(앱이 가진 비밀의 sha256)
create table if not exists oauth_states (
  state_hash text primary key,
  verifier text not null,
  app_hash text,
  expires_at integer not null
);

-- Google 로그인 결과를 앱·화면에 넘기는 일회용 표. key_hash: 웹은 로그인 코드(쿠키)의 해시, 앱은 app_hash.
-- 앱은 브라우저에서 '이 기기에서 시작한 로그인'을 확인(ticket)해야 approved가 된다.
create table if not exists oauth_grants (
  key_hash text primary key,
  user_id text references users (id) on delete cascade,
  ticket_hash text,
  status text not null check (status in ('pending', 'approved', 'error')),
  error text,
  expires_at integer not null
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
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search', 'task', 'event', 'template', 'pref')),
  guid text not null,
  usn integer not null,
  data text not null,
  primary key (user_id, kind, guid)
);
create index if not exists sync_entities_user_usn on sync_entities (user_id, usn);

create table if not exists sync_expunged (
  user_id text not null references users (id) on delete cascade,
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search', 'task', 'event', 'template', 'pref')),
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

-- AI(6단계): 첨부에서 뽑은 글(사진·PDF 글자 인식, 녹음 받아쓰기). 같은 파일은 한 번만 처리한다.
create table if not exists ai_texts (
  user_id text not null references users (id) on delete cascade,
  hash text not null,
  kind text not null check (kind in ('ocr', 'audio')),
  text text not null,
  updated integer not null,
  primary key (user_id, hash)
);
create index if not exists ai_texts_updated on ai_texts (user_id, updated);

-- AI 요청 수 (하루 한도)
create table if not exists ai_usage (
  user_id text not null references users (id) on delete cascade,
  day text not null,
  count integer not null,
  primary key (user_id, day)
);

create table if not exists note_comments (
  id text primary key,
  owner_id text not null references users (id) on delete cascade,
  note_guid text not null,
  parent_id text,
  author_id text,
  author_email text not null,
  quote text,
  body text not null,
  created integer not null,
  updated integer not null,
  resolved_at integer,
  resolved_by text
);
create index if not exists note_comments_note on note_comments (owner_id, note_guid, created);
-- 이모지 반응 (comments.py): 본문 글(quote)이나 댓글(comment_id)에 단다. 한 사람이 같은 곳에 같은 이모지는 하나
create table if not exists note_reactions (
  id text primary key,
  owner_id text not null references users (id) on delete cascade,
  note_guid text not null,
  comment_id text,
  quote text,
  emoji text not null,
  author_id text not null,
  author_email text not null,
  created integer not null
);
create index if not exists note_reactions_note on note_reactions (owner_id, note_guid, created);
-- 일기 공유 링크: 고른 일기 여러 개를 한 링크로 (diarylinks.py, v22). 비밀번호는 scrypt 해시
create table if not exists diary_links (
  token text primary key,
  owner_id text not null references users (id) on delete cascade,
  title text not null,
  guids text not null,
  password_hash text,
  hide_location integer not null default 0,
  created_at integer not null,
  expires_at integer
);
create index if not exists diary_links_owner on diary_links (owner_id, created_at);
-- 공유 편집자·링크 방문자가 주인 저장소에 실제로 올린 파일 (files.py). 편집자가 본문에 새 첨부를 넣을 때
-- 이 표에 있는(내용을 가진 것이 확인된) 파일만 허락한다: 주인의 다른 파일 MD5만 알아서 받아 가지 못하게 (v20)
create table if not exists shared_uploads (
  owner_id text not null references users (id) on delete cascade,
  actor text not null,
  hash text not null,
  created_at integer not null,
  primary key (owner_id, actor, hash)
);

create table if not exists cal_feeds (
  user_id text primary key references users (id) on delete cascade,
  token text not null unique,
  tz text not null,
  tasks integer not null,
  reminders integer not null,
  created integer not null
);

-- 의미 검색(임베딩을 쓸 때): 노트마다 벡터 하나. digest가 바뀌면 다시 만든다
-- 스페이스 (spaces.py): 여러 사람이 같이 쓰는 공간. 넣은 노트북은 멤버 모두에게 멤버 권한으로 열린다
create table if not exists spaces (
  id text primary key,
  owner_id text not null references users (id) on delete cascade,
  name text not null,
  description text not null default '',
  created_at integer not null,
  updated_at integer not null
);
create table if not exists space_members (
  space_id text not null references spaces (id) on delete cascade,
  email text not null,
  role text not null check (role in ('read', 'modify', 'full')),
  invited_by text,
  created_at integer not null,
  primary key (space_id, email)
);
create index if not exists space_members_email on space_members (email);
create table if not exists space_notebooks (
  space_id text not null references spaces (id) on delete cascade,
  owner_id text not null references users (id) on delete cascade,
  notebook_guid text not null,
  added_by text,
  created_at integer not null,
  primary key (space_id, owner_id, notebook_guid)
);
create index if not exists space_notebooks_nb on space_notebooks (owner_id, notebook_guid);
create table if not exists space_pins (
  space_id text not null references spaces (id) on delete cascade,
  owner_id text not null references users (id) on delete cascade,
  note_guid text not null,
  created_at integer not null,
  primary key (space_id, owner_id, note_guid)
);

create table if not exists note_vectors (
  user_id text not null references users (id) on delete cascade,
  guid text not null,
  model text not null,
  digest text not null,
  vec blob not null,
  primary key (user_id, guid)
);

-- 구글·아웃룩 캘린더 양방향 연결 (calsync.py)
create table if not exists cal_accounts (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  provider text not null,
  email text not null default '',
  tz text not null default 'UTC',
  access_token text not null default '',
  refresh_token text not null default '',
  expires_at integer not null default 0,
  sync_token text,
  push_new integer not null default 0,
  last_sync integer,
  last_error text,
  created_at integer not null
);
create table if not exists cal_links (
  account_id text not null references cal_accounts (id) on delete cascade,
  event_guid text not null,
  remote_id text not null,
  remote_updated integer not null default 0,
  local_updated integer not null default 0,
  extra text,
  primary key (account_id, event_guid)
);
create index if not exists cal_links_remote on cal_links (account_id, remote_id);
create table if not exists cal_states (
  state text primary key,
  user_id text not null references users (id) on delete cascade,
  provider text not null,
  tz text not null,
  verifier text not null,
  pending text,
  created_at integer not null
);
create table if not exists api_tokens (
  id text primary key,
  user_id text not null references users (id) on delete cascade,
  name text not null,
  token_hash text not null unique,
  can_write integer not null default 0,
  created_at integer not null,
  last_used_at integer
);
create index if not exists api_tokens_user on api_tokens (user_id);
create table if not exists mailin_codes (
  user_id text primary key references users (id) on delete cascade,
  code text not null unique,
  created_at integer not null
);
-- 계정별 AI 키 (aikeys.py). key_enc는 AES-GCM으로 암호화한 키(비밀 값은 DB 밖). 키 자체는 어떤 응답에도 내보내지 않는다
create table if not exists ai_keys (
  user_id text primary key references users (id) on delete cascade,
  provider text not null,
  model text not null,
  base_url text not null default '',
  key_enc text not null default '',
  key_hint text not null default '',
  stt_model text not null default '',
  embed_model text not null default '',
  saved_at integer not null
);
-- 계정별 AI 한도·멈춤 (0이면 제한 없음)
create table if not exists ai_prefs (
  user_id text primary key references users (id) on delete cascade,
  paused integer not null default 0,
  daily_requests integer not null default 100,
  monthly_requests integer not null default 1500,
  monthly_tokens integer not null default 2000000,
  auto_ocr integer not null default 0
);
-- AI 호출 기록 (사용량 화면·한도 계산). 40일 지난 것은 지운다
create table if not exists ai_calls (
  id integer primary key,
  user_id text not null references users (id) on delete cascade,
  at integer not null,
  feature text not null,
  source text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  status text not null default 'pending'
);
create index if not exists ai_calls_user_at on ai_calls (user_id, at);
-- 비밀번호 없는 계정(Google 로그인)이 AI 키를 바꿀 때 메일로 받는 확인 코드 (10분)
create table if not exists ai_reauth_codes (
  user_id text primary key references users (id) on delete cascade,
  code_hash text not null,
  expires_at integer not null,
  tries integer not null default 0
);
"""

# 자주 도는 조회를 빠르게 하는 색인 (v19). 데이터는 그대로이고 없어도 결과는 같다 — 만들다 실패하면 경고만 남긴다.
INDEXES = (
    # 공유 노트북·스페이스 화면: 노트북 안 노트만 (예전엔 주인의 노트 전부를 읽어 JSON을 풀었다)
    "create index if not exists sync_entities_note_nb on sync_entities (user_id, json_extract(data, '$.notebookGuid')) where kind = 'note'",
    # '나에게 맡겨진 작업': 모든 사람의 작업을 훑지 않게
    "create index if not exists sync_entities_task_assignee on sync_entities (lower(json_extract(data, '$.assignee.email'))) where kind = 'task'",
    "create index if not exists users_email_lower on users (lower(email))",
    "create index if not exists note_comments_parent on note_comments (parent_id)",
    "create index if not exists ai_calls_source_at on ai_calls (source, at)",
    "create index if not exists cal_accounts_user on cal_accounts (user_id)",
    "create index if not exists spaces_owner on spaces (owner_id)",
)


def dumps(obj: Any) -> str:
    """DB에 넣을 JSON. NaN·Infinity는 JSON이 아니라(브라우저가 못 읽어 그 계정 동기화가 멈춘다) ValueError"""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


def connect(path: Path) -> sqlite3.Connection:
    if str(path) != ":memory:":
        path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), isolation_level=None, timeout=30, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("pragma foreign_keys = on")
    conn.execute("pragma busy_timeout = 30000")
    conn.execute("pragma synchronous = normal")
    return conn


def _finite(v: Any, found: list[bool]) -> Any:
    if isinstance(v, float) and not math.isfinite(v):
        found[0] = True
        return None
    if isinstance(v, dict):
        return {k: _finite(x, found) for k, x in v.items()}
    if isinstance(v, list):
        return [_finite(x, found) for x in v]
    return v


def fix_non_finite(conn: sqlite3.Connection) -> int:
    """v21: 예전 판이 받아 둔 NaN·Infinity(JSON이 아님)를 null로 바꾼다. 그대로 두면 그 계정의 동기화 받기가
    브라우저에서 깨진다. 고친 항목은 USN을 올려 기기들이 고친 판을 다시 받게 한다. 고친 개수를 돌려준다."""
    fixed = 0
    conn.execute("begin immediate")
    try:
        rows = conn.execute(
            "select user_id, kind, guid, data from sync_entities where data like '%NaN%' or data like '%Infinity%'"
        ).fetchall()
        for user_id, kind, guid, data in rows:
            found = [False]
            clean = _finite(json.loads(data), found)
            if not found[0]:
                continue  # 글 속의 'NaN' 같은 낱말일 뿐
            conn.execute("insert into sync_accounts (user_id) values (?) on conflict (user_id) do nothing", (user_id,))
            usn = conn.execute(
                "update sync_accounts set update_count = update_count + 1 where user_id = ? returning update_count", (user_id,)
            ).fetchone()[0]
            conn.execute(
                "update sync_entities set data = ?, usn = ? where user_id = ? and kind = ? and guid = ?",
                (dumps(clean), usn, user_id, kind, guid),
            )
            fixed += 1
        for vid, data in conn.execute(
            "select id, data from note_versions where data like '%NaN%' or data like '%Infinity%'"
        ).fetchall():
            found = [False]
            clean = _finite(json.loads(data), found)
            if found[0]:
                conn.execute("update note_versions set data = ? where id = ?", (dumps(clean), vid))
                fixed += 1
        conn.execute("commit")
    except BaseException:
        conn.execute("rollback")
        raise
    if fixed:
        log.warning("숫자가 아닌 값(NaN·Infinity)이 든 항목 %d개를 고쳤습니다.", fixed)
    return fixed


def init(path: Path) -> None:
    conn = connect(path)
    try:
        conn.execute("pragma journal_mode = wal")
        old = conn.execute("pragma user_version").fetchone()[0]
        migrate(conn)
        conn.executescript(SCHEMA)
        if 0 < old < 21:
            fix_non_finite(conn)
        for sql in INDEXES:
            try:
                conn.execute(sql)
            except sqlite3.Error as e:  # 예: 아주 옛 SQLite. 색인 없이도 동작은 같다
                log.warning("색인을 만들지 못했습니다 (%s): %s", e, sql)
        conn.execute(f"pragma user_version = {SCHEMA_VERSION}")
    finally:
        conn.close()


# 동기화 표의 kind 검사 조건을 넓힐 때: SQLite는 check를 바꿀 수 없어 표를 새로 만들어 옮긴다
_KIND_TABLES = {
    "sync_entities": ("user_id, kind, guid, usn, data", "create index sync_entities_user_usn on sync_entities (user_id, usn)"),
    "sync_expunged": ("user_id, kind, guid, usn", "create index sync_expunged_user_usn on sync_expunged (user_id, usn)"),
}


def migrate(conn: sqlite3.Connection) -> None:
    """예전 판 DB를 지금 스키마로. v5: 작업(task)·일정(event), v6: 템플릿(template)·공용 설정(pref) 종류 추가, v10: users.google_sub"""
    users = conn.execute("select 1 from sqlite_master where type = 'table' and name = 'users'").fetchone()
    if users and not any(r[1] == "google_sub" for r in conn.execute("pragma table_info(users)")):
        conn.execute("alter table users add column google_sub text")
    for table, (cols, index) in _KIND_TABLES.items():
        row = conn.execute("select sql from sqlite_master where type = 'table' and name = ?", (table,)).fetchone()
        if row is None or "'pref'" in row[0]:
            continue
        new_sql = re.sub(r"kind in \([^)]*\)", "kind in (" + ", ".join(f"'{k}'" for k in ALL_KINDS) + ")", row[0])
        conn.execute("begin immediate")
        try:
            conn.execute(f"alter table {table} rename to {table}_old")
            conn.execute(f"drop index if exists {table}_user_usn")
            conn.execute(new_sql)
            conn.execute(f"insert into {table} ({cols}) select {cols} from {table}_old")
            conn.execute(f"drop table {table}_old")
            conn.execute(index)
            conn.execute("commit")
        except BaseException:
            conn.execute("rollback")
            raise


class Pool:
    """요청마다 새로 열고 닫던 연결(라즈베리파이에서 요청당 수 ms)을 재사용한다.
    연결은 한 번에 한 요청만 쓴다(빌려 갔다 돌려준다). 돌려받을 때 트랜잭션이 열려 있으면 되돌린다."""

    def __init__(self, path: Path, keep: int = 4):
        self.path, self.keep = path, keep
        self.idle: list[sqlite3.Connection] = []
        self.lock = threading.Lock()

    def get(self) -> sqlite3.Connection:
        with self.lock:
            if self.idle:
                return self.idle.pop()
        return connect(self.path)

    def put(self, c: sqlite3.Connection) -> None:
        try:
            if c.in_transaction:
                c.execute("rollback")
        except sqlite3.Error:
            c.close()
            return
        with self.lock:
            if len(self.idle) < self.keep:
                self.idle.append(c)
                return
        c.close()

    def close(self) -> None:
        with self.lock:
            idle, self.idle = self.idle, []
        for c in idle:
            c.close()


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
