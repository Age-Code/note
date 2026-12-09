#!/bin/sh
# 라즈베리파이 자동 업데이트: 새 이미지가 있으면 받아 note 컨테이너만 바꾼다. 없으면 아무것도 안 한다.
# systemd 타이머(note-update.timer)가 5분마다 돌린다. 직접 돌려도 된다: ./deploy/note-update.sh
# 빌드는 GitHub Actions가 하므로 Pi는 받기(수십 MB)와 재시작(몇 초)만 한다.
#
# 아래 전체를 { } 로 묶어 둔 것은 git pull이 이 파일 자체를 바꿔도 실행 중인 내용이 흔들리지 않게 하려는 것.
{
set -eu
cd "$(dirname "$0")/.."

# 1) docker-compose.yml 같은 배포 파일도 최신으로. 실패해도(네트워크·로컬 수정) 이미지 교체는 계속한다.
if ! git pull --ff-only -q 2>/dev/null; then
  echo "git pull 실패: 저장소 파일은 그대로 두고 이미지만 확인합니다 (git status 확인)" >&2
fi

# 2) 새 이미지 받기. 바뀐 게 없으면 여기서 몇 KB만 주고받고 끝난다.
before=$(docker compose images -q note 2>/dev/null || true)
docker compose pull -q note
docker compose up -d note
after=$(docker compose images -q note 2>/dev/null || true)

if [ "$before" != "$after" ]; then
  echo "note 업데이트: ${before:-없음} -> $after"
  docker image prune -f >/dev/null   # 예전 이미지 정리 (SD카드 공간)
fi
exit 0
}
