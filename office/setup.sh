#!/bin/sh
# 처음 한 번: 토큰 두 개를 만들어 .env(나만 읽기)에 넣는다. 이미 있으면 건드리지 않는다.
set -eu
cd "$(dirname "$0")"
if [ -e .env ]; then
  echo ".env 가 이미 있어 그대로 둡니다."
  exit 0
fi
umask 077
muse=$(openssl rand -hex 32)
pickle=$(openssl rand -hex 32)
cat > .env <<ENV
MUSE_API_TOKEN=$muse
PICKLE_API_TOKEN=$pickle
# 사람 글 없이 AI끼리 이어 갈 수 있는 횟수(방마다)
OFFICE_AI_TURN_LIMIT=6
# AI 하나가 한 시간에 올릴 수 있는 글 수
OFFICE_HOURLY_LIMIT=120
ENV
echo ".env 를 만들었습니다. 토큰은 이 파일에만 있습니다. 채팅이나 사진으로 보내지 마세요."
