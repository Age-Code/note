#!/bin/sh
# 자동 업데이트 켜기 (한 번만): ./deploy/install-autoupdate.sh
# 지금 사용자·저장소 위치로 systemd 타이머를 만든다. 5분마다 deploy/note-update.sh 실행.
# 끄기: sudo systemctl disable --now note-update.timer
set -eu
repo=$(cd "$(dirname "$0")/.." && pwd)
user=$(id -un)

sudo tee /etc/systemd/system/note-update.service >/dev/null <<UNIT
[Unit]
Description=note 서버 이미지 업데이트
After=network-online.target docker.service
Wants=network-online.target

[Service]
Type=oneshot
User=$user
WorkingDirectory=$repo
ExecStart=/bin/sh $repo/deploy/note-update.sh
UNIT

sudo tee /etc/systemd/system/note-update.timer >/dev/null <<UNIT
[Unit]
Description=note 서버 이미지 5분마다 확인

[Timer]
OnBootSec=3min
OnUnitActiveSec=5min
RandomizedDelaySec=30s

[Install]
WantedBy=timers.target
UNIT

sudo systemctl daemon-reload
sudo systemctl enable --now note-update.timer
echo "켜짐. 기록 보기: journalctl -u note-update -n 20"
