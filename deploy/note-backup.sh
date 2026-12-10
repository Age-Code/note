#!/bin/sh
# 노트 데이터를 다른 디스크로 매일 백업한다 (예: 데이터는 USB, 백업은 SD카드).
#   ./deploy/note-backup.sh                  ~/note-backups 에 백업
#   ./deploy/note-backup.sh /다른/폴더        지정한 폴더에 백업
# 남는 것:  db/note-날짜.db (최근 7개, NOTE_BACKUP_KEEP로 바꿈), files/ (첨부, 새 파일만 더함), ai-secret.key
# 서버를 멈추지 않는다. DB는 app.cli backup 으로 일관된 사본을 만든다.
# 자동 업데이트(note-update.sh)와 같은 잠금을 써서 컨테이너 교체 중에는 기다렸다 한다.
# 매일 새벽 4시 (root로 돌리면 첨부를 rsync로 새 파일만 옮겨 빠르다):
#   sudo crontab -e  →  0 4 * * * /home/gwang/note/deploy/note-backup.sh /home/gwang/note-backups >> /var/log/note-backup.log 2>&1
{
set -eu
umask 077   # 백업(DB 사본·ai-secret.key)은 만든 사람만 읽게
cd "$(dirname "$0")/.."

dest=${1:-$HOME/note-backups}
keep=${NOTE_BACKUP_KEEP:-7}
mkdir -p "$dest/db" "$dest/files"
chmod 700 "$dest"

exec 9>>.note-update.lock
# root(cron)로 처음 만들었으면 자동 업데이트(일반 계정)도 열 수 있게 주인을 저장소 주인으로
[ "$(id -u)" = 0 ] && chown --reference=. .note-update.lock 2>/dev/null || true
if ! flock -w 600 9; then
  echo "$(date '+%F %T') 업데이트가 10분 넘게 진행 중이라 이번 백업은 건너뜁니다" >&2
  exit 1
fi

stamp=$(date +%F)
# 1) DB: 서버 안에서 일관된 사본을 만들고 꺼낸다
docker compose exec -T note python -m app.cli backup /data/backup.db
docker compose cp note:/data/backup.db "$dest/db/note-$stamp.db"
docker compose exec -T note rm -f /data/backup.db

# 2) 첨부: 데이터가 호스트 폴더(NOTE_DATA)에 있고 root로 돌면 rsync로 새 파일만, 아니면 통째로 복사
#    (첨부 파일은 서버 계정만 읽을 수 있게 만들어져서 rsync는 root가 필요하다)
data=$(sed -n 's/^NOTE_DATA=//p' .env 2>/dev/null | tail -n1 | tr -d '"'"'")
if [ -n "$data" ] && [ "${data#/}" != "$data" ] && [ "$(id -u)" = 0 ] && [ -d "$data/files" ] && command -v rsync >/dev/null; then
  rsync -a "$data/files/" "$dest/files/"
else
  rm -rf "$dest/files.new"
  if docker compose cp note:/data/files "$dest/files.new" 2>/dev/null; then
    rm -rf "$dest/files" && mv "$dest/files.new" "$dest/files"
  fi
fi
# AI 키 암호화 비밀 값(서버만 읽을 수 있는 파일이라 컨테이너에서 꺼낸다). NOTE_SECRET_KEY를 쓰면 없다.
if docker compose cp note:/data/ai-secret.key "$dest/ai-secret.key.new" 2>/dev/null; then
  chmod 600 "$dest/ai-secret.key.new" && mv "$dest/ai-secret.key.new" "$dest/ai-secret.key"
fi

# 3) 오래된 DB 사본 정리
ls -1t "$dest/db"/note-*.db 2>/dev/null | tail -n +$((keep + 1)) | while read -r f; do rm -f "$f"; done

echo "$(date '+%F %T') 백업 완료: $dest ($(du -sh "$dest" | cut -f1))"
exit 0
}
