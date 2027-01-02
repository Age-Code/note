"""python -m app.cli backup /data/backup.db : 서버를 멈추지 않고 DB를 파일 하나로 복사한다."""
import os
import sqlite3
import sys


def main(argv: list[str]) -> int:
    if len(argv) != 2 or argv[0] != "backup":
        print(__doc__, file=sys.stderr)
        return 2
    os.umask(0o077)
    src = sqlite3.connect(f"file:{os.environ.get('OFFICE_DB', '/data/office.db')}?mode=rw", uri=True)
    dst = sqlite3.connect(argv[1])
    with dst:
        src.backup(dst)
    dst.close()
    src.close()
    print(f"백업 완료: {argv[1]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
