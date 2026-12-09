#!/bin/sh
# note 컨테이너를 안전하게 (다시) 띄운다. 손으로 재시작할 때 `docker compose up -d` 대신 이걸 쓰세요.
#   ./deploy/note-up.sh            설정(.env, server/.env)을 바꾼 뒤 다시 띄우기
#   ./deploy/note-up.sh --pull     최신 이미지를 받아서 띄우기
# 자동 업데이트(note-update.sh)와 같은 잠금을 써서 둘이 겹치지 않는다. 겹치면 compose가 컨테이너를
# 바꾸는 도중 서로 부딪혀 "<id>_note-note-1 is already in use" 같은 이름 충돌이 남는다.
# 그런 식으로 남은 컨테이너(이름이 '<12자리 id>_' 로 시작)는 띄우기 전에 지운다. 데이터는 볼륨에 있어 안전하다.
{
set -eu
cd "$(dirname "$0")/.."

pull=0
[ "${1:-}" = "--pull" ] && pull=1

if [ "${NOTE_LOCK_HELD:-}" != 1 ]; then
  exec 9>.note-update.lock
  if ! flock -w 600 9; then
    echo "다른 업데이트가 10분 넘게 진행 중이라 멈춥니다. journalctl -u note-update 를 확인하세요." >&2
    exit 1
  fi
fi

# compose가 컨테이너를 바꾸다 멈추면 옛 컨테이너가 '<id>_<이름>' 으로 남는다. 그것만 골라 지운다.
cleanup() {
  project=$(docker compose config --format json 2>/dev/null | sed -n 's/^ *"name": *"\([^"]*\)".*/\1/p' | head -n1)
  [ -n "$project" ] || project=$(basename "$PWD")
  docker ps -a \
    --filter "label=com.docker.compose.project=$project" \
    --filter "label=com.docker.compose.service=note" \
    --format '{{.ID}} {{.Names}}' |
  while read -r id name; do
    case "$name" in
      [0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f][0-9a-f]_*)
        echo "남은 컨테이너 정리: $name" >&2
        docker rm -f "$id" >/dev/null ;;
    esac
  done
}

[ "$pull" = 1 ] && docker compose pull -q note
cleanup
if ! docker compose up -d note; then
  echo "띄우기 실패, 남은 컨테이너를 정리하고 한 번 더 시도합니다" >&2
  cleanup
  docker compose up -d note
fi
exit 0
}
