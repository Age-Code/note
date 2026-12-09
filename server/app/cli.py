"""관리 명령. 예) python -m app.cli create-user me@example.com
             python -m app.cli set-password me@example.com
             python -m app.cli confirm me@example.com
             python -m app.cli list-users
             python -m app.cli delete-user someone@example.com
             python -m app.cli backup /data/backup-2026-12-07.db
             python -m app.cli gc-files
"""
from __future__ import annotations

import argparse
import getpass
import sys
import uuid
from pathlib import Path

from . import db
from .files import files_root, gc_user, remove_user_files
from .auth import PASSWORD_MAX, PASSWORD_MIN, norm_email
from .config import load
from .security import hash_password, now_ms


def _password(args) -> str:
    p = args.password or getpass.getpass("비밀번호: ")
    if not (PASSWORD_MIN <= len(p) <= PASSWORD_MAX):
        sys.exit(f"비밀번호는 {PASSWORD_MIN}~{PASSWORD_MAX}자로 정해 주세요.")
    return p


def main(argv: list[str] | None = None) -> None:
    ap = argparse.ArgumentParser(prog="python -m app.cli", description="note 서버 관리")
    sub = ap.add_subparsers(dest="cmd", required=True)
    c = sub.add_parser("create-user", help="계정 만들기 (이메일 확인된 상태로)")
    c.add_argument("email")
    c.add_argument("--password")
    p = sub.add_parser("set-password", help="비밀번호 바꾸기 (모든 기기 로그아웃)")
    p.add_argument("email")
    p.add_argument("--password")
    sub.add_parser("confirm", help="이메일 확인 처리").add_argument("email")
    sub.add_parser("list-users", help="계정 목록")
    sub.add_parser("delete-user", help="계정과 그 노트를 모두 지우기").add_argument("email")
    sub.add_parser("backup", help="서버를 멈추지 않고 DB를 파일 하나로 백업 (첨부는 files 폴더를 따로 복사)").add_argument("path")
    sub.add_parser("gc-files", help="어느 노트에도 없는 첨부 파일 정리")
    args = ap.parse_args(argv)

    s = load()
    db.init(s.database)
    conn = db.connect(s.database)
    try:
        if args.cmd == "backup":
            dest = db.connect(Path(args.path))
            try:
                conn.backup(dest)
            finally:
                dest.close()
            print(f"백업했습니다: {args.path}")
            return
        if args.cmd == "gc-files":
            total = sum(gc_user(conn, s, r["id"]) for r in conn.execute("select id from users").fetchall())
            print(f"첨부 {total}개를 지웠습니다. (위치: {files_root(s)})")
            return
        if args.cmd == "list-users":
            for r in conn.execute("select email, email_confirmed_at, created_at from users order by created_at"):
                print(f"{r['email']}\t{'확인됨' if r['email_confirmed_at'] else '미확인'}")
            return
        email = norm_email_or_exit(args.email)
        row = conn.execute("select id from users where email = ?", (email,)).fetchone()
        if args.cmd == "create-user":
            if row:
                sys.exit("이미 있는 이메일입니다.")
            pw = hash_password(_password(args))
            uid = str(uuid.uuid4())
            with db.write(conn):
                conn.execute(
                    "insert into users (id, email, password_hash, email_confirmed_at, created_at) values (?, ?, ?, ?, ?)",
                    (uid, email, pw, now_ms(), now_ms()),
                )
                conn.execute("insert into sync_accounts (user_id) values (?)", (uid,))
            print(f"만들었습니다: {email}")
            return
        if not row:
            sys.exit("그런 계정이 없습니다.")
        if args.cmd == "set-password":
            pw = hash_password(_password(args))
            with db.write(conn):
                conn.execute("update users set password_hash = ? where id = ?", (pw, row["id"]))
                conn.execute("delete from sessions where user_id = ?", (row["id"],))
                conn.execute("delete from ai_keys where user_id = ?", (row["id"],))
            print("비밀번호를 바꿨습니다(계정별 AI 키도 지움). 모든 기기에서 다시 로그인해야 합니다.")
        elif args.cmd == "confirm":
            with db.write(conn):
                conn.execute("update users set email_confirmed_at = coalesce(email_confirmed_at, ?) where id = ?", (now_ms(), row["id"]))
            print("이메일을 확인 처리했습니다.")
        elif args.cmd == "delete-user":
            if input(f"{email} 계정과 노트를 모두 지웁니다. 계속하려면 이메일을 다시 입력하세요: ").strip().lower() != email:
                sys.exit("취소했습니다.")
            with db.write(conn):
                conn.execute("delete from note_shares where email = ?", (email,))
                conn.execute("delete from notebook_shares where email = ?", (email,))
                conn.execute("delete from users where id = ?", (row["id"],))
            remove_user_files(s, row["id"])
            print("지웠습니다.")
    finally:
        conn.close()


def norm_email_or_exit(e: str) -> str:
    try:
        return norm_email(e)
    except Exception:
        sys.exit("이메일 주소 형식을 확인하세요.")


if __name__ == "__main__":
    main()
