import sqlite3
import threading
from contextlib import contextmanager

SCHEMA = """
CREATE TABLE IF NOT EXISTS rooms(
  room_id TEXT PRIMARY KEY, room_name TEXT NOT NULL, participants TEXT NOT NULL,
  ai_turns INTEGER NOT NULL DEFAULT 0,  -- 마지막 사람 글 뒤로 AI가 올린 글·작업 수
  created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS messages(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(room_id),
  author TEXT NOT NULL, via TEXT NOT NULL,  -- via: 실제로 보낸 토큰의 주인
  role TEXT NOT NULL, content TEXT NOT NULL, attachments TEXT NOT NULL, task_seq INTEGER,
  idempotency_key TEXT, body_hash TEXT NOT NULL, created_at TEXT NOT NULL, created_ts REAL NOT NULL,
  UNIQUE(via, idempotency_key));
CREATE INDEX IF NOT EXISTS messages_room ON messages(room_id, seq);
CREATE INDEX IF NOT EXISTS messages_rate ON messages(via, created_ts);
CREATE TABLE IF NOT EXISTS acks(
  agent TEXT NOT NULL, seq INTEGER NOT NULL REFERENCES messages(seq), PRIMARY KEY(agent, seq)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS tasks(
  seq INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL REFERENCES rooms(room_id),
  title TEXT NOT NULL, description TEXT NOT NULL, assignee TEXT, status TEXT NOT NULL,
  created_by TEXT NOT NULL, via TEXT NOT NULL, claimed_by TEXT, run_id TEXT,
  result_summary TEXT, message_seq INTEGER, reason TEXT,
  question TEXT, options TEXT, review_answer TEXT,
  created_at TEXT NOT NULL, created_ts REAL NOT NULL, updated_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS tasks_room ON tasks(room_id, status);
CREATE INDEX IF NOT EXISTS tasks_rate ON tasks(via, created_ts);
"""


class DB:
    """연결 하나를 잠금으로 나눠 쓴다. AI 둘이 5분마다 부르는 규모에는 이것으로 충분하다."""

    def __init__(self, path: str):
        self._lock = threading.Lock()
        self._con = sqlite3.connect(path, check_same_thread=False, isolation_level=None)
        self._con.row_factory = sqlite3.Row
        self._con.execute("PRAGMA journal_mode=WAL")
        self._con.execute("PRAGMA foreign_keys=ON")
        self._con.executescript(SCHEMA)

    @contextmanager
    def tx(self):
        with self._lock:
            self._con.execute("BEGIN IMMEDIATE")
            try:
                yield self._con
            except BaseException:
                self._con.execute("ROLLBACK")
                raise
            self._con.execute("COMMIT")

    def close(self):
        with self._lock:
            self._con.close()
