# 라즈베리파이에 note 서버 올리기

note 서버는 Python(FastAPI) 프로그램 하나와 SQLite 파일 하나로 돕니다. 화면(웹 앱)도 같은 서버가 내주므로
라즈베리파이 한 대만 있으면 `http://라즈베리파이주소:8000` 으로 바로 씁니다. 메모리는 40 MB 안팎입니다.

- 권장: Raspberry Pi 4/5, **64비트** Raspberry Pi OS(Bookworm 이상). Pi 3도 64비트 OS면 됩니다.
- 데이터: `note.db` 파일 하나 (Docker면 `note-data` 볼륨 안 `/data/note.db`)

방법은 둘입니다. 처음이라면 **방법 A(Docker)** 가 가장 간단합니다.

---

## 방법 A. Docker (권장)

### 1. Docker 설치 (한 번만)

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # 다시 로그인하면 sudo 없이 docker 사용
```

### 2. 코드 받기와 설정

```bash
git clone https://github.com/Age-Code/note.git note
cd note
cp server/.env.example server/.env
nano server/.env      # 필요한 것만 고치기 (아래 '설정' 참고). 그대로 둬도 뜹니다.
```

### 3. 이미지 받기와 실행

서버 이미지는 main에 머지될 때마다 GitHub Actions가 Pi용(linux/arm64)으로 빌드해 `ghcr.io/age-code/note` 에 올립니다.
Pi는 받아서 실행만 하므로 빌드 부담이 없습니다. 저장소가 비공개라 이미지도 비공개여서, 받으려면 한 번 로그인해야 합니다.

1. GitHub → Settings → Developer settings → Personal access tokens → **Tokens (classic)** → Generate new token (classic).
   권한은 **`read:packages` 하나만** 체크합니다(이미지 받기 전용). 만료일은 원하는 대로.
   (Fine-grained 토큰은 GitHub 패키지 레지스트리에 쓸 수 없습니다.)
2. Pi에서 로그인합니다. 토큰은 화면에 보이지 않게 붙여 넣으면 됩니다.

   ```bash
   docker login ghcr.io -u <GitHub 아이디>      # Password: 에 토큰 붙여 넣기
   ```

3. 받아서 실행합니다.

   ```bash
   docker compose pull
   docker compose up -d
   docker compose logs -f note      # 로그 보기 (Ctrl+C로 나가기)
   ```

포트는 기본으로 **Pi 안에서만**(`127.0.0.1:8000`) 열립니다. Cloudflare Tunnel처럼 Pi 안에서 접속하는 경우 그대로 두면 됩니다.
집 안 다른 기기에서 `http://<라즈베리파이 IP>:8000` 으로 열려면 저장소 맨 위에 `.env` 파일을 만들어 `NOTE_BIND=0.0.0.0` 을 넣고 `docker compose up -d` 합니다.
(`docker-compose.yml` 은 고치지 마세요. 고치면 `git pull` 이 막힙니다. Pi마다 다른 값은 `.env` 에 넣고, 이 파일은 git이 무시합니다.)

Pi에서 직접 빌드하고 싶으면 `docker build -t ghcr.io/age-code/note:latest .` 후 `docker compose up -d` (Pi 3에서는 수 분 동안 CPU를 다 씁니다. 자동 업데이트를 켜 두면 다음 확인 때 받은 이미지로 바뀝니다).

### 4. 내 계정 만들기

화면에서 **계정 만들기**로 가입해도 되고, 서버에서 바로 만들어도 됩니다(이메일 확인된 상태로 만들어짐).

```bash
docker compose exec note python -m app.cli create-user me@example.com
```

혼자(또는 가족만) 쓸 거면 계정을 다 만든 뒤 `server/.env` 에서 `NOTE_ALLOW_SIGNUP=false` 로 바꾸고 `docker compose up -d` 로 다시 띄우세요. 남이 가입할 수 없게 됩니다.

### 자동 업데이트 (권장)

한 번만 켜 두면 main에 머지된 뒤 몇 분 안에 Pi가 새 이미지를 받아 교체합니다(교체 중 몇 초 끊김).

```bash
./deploy/install-autoupdate.sh                # 5분마다 확인하는 systemd 타이머를 만듦 (sudo 비밀번호 물음)
journalctl -u note-update -n 20               # 기록 보기
sudo systemctl start note-update              # 지금 바로 한 번 확인
```

- 확인할 때마다 `git pull` 로 `docker-compose.yml` 같은 배포 파일도 최신으로 맞추고, 새 이미지가 있을 때만 컨테이너를 바꾸고 예전 이미지를 지웁니다.
- 이미지는 머지 후 GitHub에서 빌드가 끝나야 올라옵니다(테스트 포함 10분 안팎). 진행은 저장소의 Actions → server-image 에서 봅니다.
- 끄기: `sudo systemctl disable --now note-update.timer`

#### 자동 업데이트를 켠 뒤 손으로 다시 띄울 때

설정(`.env`, `server/.env`)을 바꾸고 다시 띄울 때는 `docker compose up -d` 대신 아래 명령을 쓰세요.
자동 업데이트와 같은 잠금을 써서, 타이머가 컨테이너를 바꾸는 중이면 끝날 때까지 기다렸다가 띄웁니다.
둘이 겹치면 `The container name "/<id>_note-note-1" is already in use` 같은 이름 충돌이 날 수 있는데, 이 명령은 그렇게 남은 컨테이너도 지우고 띄웁니다(데이터는 볼륨에 있어 안전).

```bash
./deploy/note-up.sh            # 설정 바꾼 뒤 다시 띄우기
./deploy/note-up.sh --pull     # 최신 이미지를 받아서 띄우기
```

이미 `docker compose up -d` 로 충돌이 났다면 `./deploy/note-up.sh` 를 한 번 돌리면 됩니다.
아래와 이 문서의 다른 곳에 나오는 `docker compose up -d` 도 자동 업데이트를 켰다면 `./deploy/note-up.sh` 로 바꿔 쓰세요.

### 직접 업데이트

```bash
git pull
./deploy/note-up.sh --pull     # 자동 업데이트를 안 켰다면 docker compose pull && docker compose up -d 도 됩니다
```

### 예전 버전으로 되돌리기

이미지는 `latest` 와 함께 커밋마다 `sha-<커밋 7자리>` 태그로도 남습니다(GitHub 저장소 → Packages → note 에서 목록 확인).
저장소 맨 위 `.env` 에 `NOTE_IMAGE_TAG=sha-abc1234` 를 넣고 `docker compose up -d` 하면 그 버전으로 고정됩니다(자동 업데이트도 그 태그만 봅니다).
줄을 지우면 다시 최신을 따라갑니다. 데이터는 볼륨에 남아 있어 그대로 이어집니다.

---

### 이미지 이름이 바뀐 경우 (evernote → note, 2026-12)

이미지 이름이 `ghcr.io/age-code/evernote` 에서 `ghcr.io/age-code/note` 로 바뀌었습니다. 자동 업데이트를 켠 Pi는 따로 할 일이 없습니다.
다음 확인 때 `git pull` 로 새 `docker-compose.yml` 을 받고 새 이름의 이미지로 바꿉니다. 데이터 볼륨은 그대로 이어집니다.
(새 이름 이미지가 처음 올라가기 전 몇 분 동안은 `journalctl -u note-update` 에 받기 실패가 보일 수 있습니다. 그동안 서버는 예전 이미지로 계속 돕니다.)

손으로 바로 옮기려면:

```bash
cd ~/note
git pull --ff-only
./deploy/note-up.sh --pull
docker image rm ghcr.io/age-code/evernote:latest   # 예전 이름 이미지 정리 (선택)
```

`.env` 에 `NOTE_IMAGE_TAG=sha-…` 로 고정해 두었다면, 그 태그는 새 이름에 없을 수 있으니 줄을 지우고 최신을 받은 뒤 다시 고정하세요.
옮기는 동안은 예전 이름에도 같은 이미지를 올리므로, 아직 `git pull` 을 못 한 Pi도 업데이트를 계속 받습니다.

## 방법 B. Docker 없이 (systemd)

```bash
sudo apt install -y python3-venv git nodejs npm   # nodejs는 20 이상 필요. 낮으면 NodeSource로 설치
sudo useradd --system --home /var/lib/note --create-home note
sudo git clone https://github.com/Age-Code/note.git /opt/note
sudo chown -R $USER /opt/note
cd /opt/note
npm ci && npm run build                          # 화면 빌드 → /opt/note/dist
python3 -m venv venv && venv/bin/pip install -r server/requirements.txt
cp server/.env.example server/.env && nano server/.env
sudo cp deploy/note.service /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now note
journalctl -u note -f                            # 로그
```

관리 명령은 같은 DB 위치로 실행합니다.

```bash
cd /opt/note/server && sudo -u note NOTE_DB=/var/lib/note/note.db ../venv/bin/python -m app.cli list-users
```

---

## 설정 (`server/.env`)

| 이름 | 기본값 | 설명 |
|---|---|---|
| `NOTE_PUBLIC_URL` | (비움) | 앱 주소. 확인·재설정 메일의 링크가 이 주소로 돌아옵니다. **메일 서버를 쓰면 꼭** 넣으세요. 예) `https://note.example.com` |
| `NOTE_ALLOW_SIGNUP` | `true` | 새 가입 허용 |
| `NOTE_AUTO_CONFIRM_EMAIL` | `false` | 가입한 이메일을 메일 확인 없이 확인됨으로 둠. 가입을 막았거나 믿는 사람만 쓸 때만 `true` |
| `NOTE_SESSION_DAYS` | `60` | 로그인 유지 기간(쓸 때마다 연장) |
| `SMTP_HOST` 등 | (비움) | 메일 서버. 비우면 메일 대신 서버 로그에 링크가 남습니다 |
| `FORWARDED_ALLOW_IPS` | `127.0.0.1` | 리버스 프록시 주소 (실제 접속 IP를 읽기 위해) |
| `NOTE_CLIENT_IP_HEADER` | (비움) | 실제 접속 IP가 든 머리글. **Cloudflare Tunnel 뒤면 `CF-Connecting-IP`** (아래 '인터넷에 공개하기 전에' 참고) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | (비움) | Google 로그인 (아래 'Google 로그인') |

### AI 설정

AI 기능(AI 편집·AI로 찾기·글자 인식·받아쓰기·AI 비서·정리 비서·의미 검색)은 **각 계정이 자기 AI 키를 넣어 자기 요금으로** 쓰는 것이 기본입니다.
서버 주인이 키를 따로 넣을 필요는 없습니다.

#### 계정별 AI 키 (환경설정 → AI 기능 → 내 AI 키, 휴대폰은 더 보기 → 내 AI 키)

- 고를 수 있는 AI: **Anthropic (Claude, 추천)** · OpenAI · Google Gemini · OpenAI 호환 직접 주소(OpenRouter, 집 안 Ollama 등). 회사마다 키와 모델(기본값 있음)을 넣습니다.
  OpenAI 키는 받아쓰기(`gpt-transcribe`)·의미 검색(`text-embedding-3-small`)에도, Gemini 키는 의미 검색(`gemini-embedding-001`)에도 씁니다. Claude는 소리를 받지 않아 받아쓰기는 OpenAI 키나 서버의 `NOTE_STT_URL`이 있어야 됩니다.
  Gemini·직접 주소로는 PDF 글자 인식이 안 되고(사진은 됨), 사진을 못 읽는 모델이면 그렇게 안내합니다.
- 키는 저장 전에 실제로 확인합니다(Claude는 요금이 들지 않는 모델 조회, OpenAI·Gemini는 모델 목록).
- **그 계정 주인의 요청에만** 그 키를 씁니다. 공유 노트 편집자, 스페이스 멤버, 공개 링크 방문자, 외부 AI 연결(MCP) 토큰은 남의 키로 AI를 부를 수 없습니다. 편집자가 남의 노트에 올린 첨부는 그 노트 주인의 키로 자동 글자 인식을 돌리지 않습니다.
- 키를 넣고·바꾸고·지울 때와 한도를 올리거나 AI를 다시 켤 때는 **비밀번호(Google 로그인 계정은 메일로 받은 코드)와 2단계 인증 코드**를 다시 묻고, 계정 메일로 알림을 보냅니다.
- 계정마다 하루·한 달 요청 수와 한 달 토큰 한도(기본 100번 / 1,500번 / 200만 토큰), **AI 멈춤** 스위치, 사용량(오늘·이달·최근 30건)을 봅니다. 1분에 `NOTE_AI_USER_RPM`(20)번까지만 보냅니다.
- 키는 AES-GCM으로 암호화해 DB에 둡니다. 암호화 비밀 값은 DB 밖에 있습니다: `NOTE_SECRET_KEY`를 넣거나, 비우면 데이터 폴더에 `ai-secret.key`(권한 600)를 처음 뜰 때 만듭니다. DB 백업(`app.cli backup`)에는 들어가지 않으니 **이 파일(또는 `NOTE_SECRET_KEY`)을 따로 보관**하세요. 잃으면 사용자가 키를 다시 넣어야 합니다.
- 키는 화면·응답·로그·오류·동기화·내보내기 어디에도 나가지 않습니다(앞 7자…뒤 4자만 보여 줌). 비밀번호를 재설정하면 키도 지워집니다.
- 직접 주소는 https 공인 주소만 됩니다. 집 안 Ollama처럼 내부 주소를 쓰려면 `NOTE_AI_URL_ALLOWLIST`에 넣습니다(예: `192.168.0.20/32` 또는 `ollama.local`). 이름을 먼저 풀어 검사하고 그 IP로만 접속하며, 넘겨주기는 따라가지 않습니다.

| 이름 | 기본값 | 설명 |
|---|---|---|
| `NOTE_AI_USER_KEYS` | `true` | 계정별 AI 키 받기 |
| `NOTE_AI_REQUIRE_USER_KEY` | `false` | `true`면 서버 키를 아무에게도 빌려주지 않음(자기 키를 넣은 계정만 AI) |
| `NOTE_SECRET_KEY` | (비움) | 키 암호화 비밀 값(아무 긴 글자). 비우면 데이터 폴더의 `ai-secret.key` |
| `NOTE_AI_URL_ALLOWLIST` | (비움) | 직접 주소로 허용할 내부 주소(쉼표로, 이름 또는 대역) |
| `NOTE_AI_USER_RPM` | `20` | 계정마다 1분에 보낼 수 있는 AI 요청 수 |

#### Gemini 무료 (기본 키, 선택)

서버 주인이 Google Gemini **무료 등급** 키 하나를 넣어 두면, 환경설정 → AI의 키 선택지에 **Gemini 무료 (기본 키)** 가 생깁니다. 계정은 키를 넣지 않고, 경고·안내(무료라 한도가 작음, 보낸 글이 Google 제품 개선에 쓰일 수 있어 민감한 노트엔 부적합, 서버 운영자 키라는 점)에 동의해야 고를 수 있습니다. 키를 넣지 않으면 선택지는 회색으로 보이고 고를 수 없습니다.

- 키는 서버 안에서만 쓰고 화면·응답·로그에 나가지 않습니다.
- 이메일을 확인한 계정만, 계정마다 하루 `NOTE_GEMINI_FREE_USER_DAILY`번, 서버 전체 하루 `NOTE_GEMINI_FREE_DAILY`번, 서버 전체 1분 `NOTE_GEMINI_FREE_RPM`번까지(무료 등급 한도 아래로 줄 세움).
- 받아쓰기·의미 검색·첨부 자동 글자 인식·PDF 인식은 무료 키로 돌리지 않습니다(노트 전체가 Google로 나가지 않게).
- 키 만들기: [Google AI Studio](https://aistudio.google.com/apikey)에서 **결제를 연결하지 않은** 프로젝트로 키를 만듭니다(결제가 연결되면 유료 등급이 됩니다). 무료로 열린 모델·한도는 AI Studio의 Rate limit 화면에서 봅니다.

| 이름 | 기본값 | 설명 |
|---|---|---|
| `NOTE_GEMINI_FREE_KEY` | (비움) | 무료 등급 Gemini 키. 넣으면 선택지가 켜짐 |
| `NOTE_GEMINI_FREE_MODEL` | `gemini-3.1-flash-lite` | 쓸 모델 (무료 등급에 열린 것으로) |
| `NOTE_GEMINI_FREE_USER_DAILY` | `30` | 계정마다 하루 요청 수 |
| `NOTE_GEMINI_FREE_DAILY` | `500` | 서버 전체 하루 요청 수 (0은 제한 없음) |
| `NOTE_GEMINI_FREE_RPM` | `8` | 서버 전체 1분 요청 수 (0은 제한 없음) |

#### 서버 키 (선택)

> **서버 키를 넣을 거라면, 남에게 빌려줄 생각이 아니면 `NOTE_AI_REQUIRE_USER_KEY=true`도 함께 넣으세요.** 그러지 않으면 이메일을 확인한 모든 계정이 서버 주인 요금으로 하루 `NOTE_AI_DAILY_LIMIT`(200)번까지 씁니다.

서버 주인이 `ANTHROPIC_API_KEY`를 넣으면 자기 키가 없는 계정도 서버 주인의 요금으로 AI를 씁니다(이메일 확인한 계정만, 하루 `NOTE_AI_DAILY_LIMIT`번까지). 자기 키를 넣은 계정은 언제나 자기 키가 먼저이고, 서버 하루 한도는 세지 않습니다. 키는 [Anthropic Console](https://console.anthropic.com/)에서 만들고, 쓴 만큼 그 계정에 요금이 붙습니다.

| 이름 | 기본값 | 설명 |
|---|---|---|
| `ANTHROPIC_API_KEY` | (비움) | 넣으면 키 없는 계정도 서버 주인 요금으로 AI 사용 |
| `NOTE_AI_MODEL` | `claude-opus-5-5` | 쓸 Claude 모델 |
| `NOTE_AI_DAILY_LIMIT` | `200` | 사용자마다 하루 AI 호출 수 |
| `NOTE_AI_AUTO_OCR` | `false` | `true`면 이미지·PDF를 올릴 때 글자 인식을 자동으로 |
| `NOTE_STT_URL` | (비움) | 받아쓰기용 OpenAI 호환 음성 인식 주소. 예) `https://api.openai.com/v1` 또는 집에서 띄운 whisper 서버 |
| `NOTE_STT_KEY` | (비움) | 그 음성 인식 서버의 키 |
| `NOTE_STT_MODEL` | `whisper-1` | 음성 인식 모델 이름 |
| `NOTE_EMBED_URL` | (비움) | 의미 검색·관련 노트용 OpenAI 호환 임베딩 주소. 예) `https://api.openai.com/v1`, `https://api.voyageai.com/v1`. 비우면 서버 안의 글자 조각 비교로 대신합니다(키 불필요) |
| `NOTE_EMBED_KEY` | (비움) | 그 임베딩 서버의 키 |
| `NOTE_EMBED_MODEL` | `text-embedding-3-small` | 임베딩 모델 이름(Voyage면 예: `voyage-3.5-lite`). 바꾸면 노트 벡터를 처음부터 다시 만듭니다 |

바꾼 뒤 `docker compose up -d --build`(또는 `sudo systemctl restart note`)로 다시 띄우면 서버 로그에 `AI 켜짐`이 찍힙니다.

### Google 로그인

이메일·비밀번호 가입과 함께 **Google로 계속하기** 버튼을 켤 수 있습니다(웹·데스크톱·휴대폰 모두). 키가 없으면 버튼이 나오지 않습니다.

1. [Google Cloud 콘솔](https://console.cloud.google.com/apis/credentials) → 사용자 인증 정보 → OAuth 클라이언트 ID(유형 **웹 애플리케이션**)를 엽니다.
2. **승인된 리디렉션 URI**에 `NOTE_PUBLIC_URL` 뒤에 `/api/auth/google/callback` 을 붙인 주소를 넣습니다. 예) `https://note.example.com/api/auth/google/callback` (승인된 JavaScript 원본은 비워도 됩니다)
3. `server/.env` 에 넣고 다시 띄웁니다.

| 이름 | 설명 |
|---|---|
| `GOOGLE_CLIENT_ID` | OAuth 클라이언트 ID (`….apps.googleusercontent.com`) |
| `GOOGLE_CLIENT_SECRET` | 클라이언트 보안 비밀번호 |

- `NOTE_PUBLIC_URL` 을 꼭 넣으세요. 리디렉션 주소를 이 값으로 만듭니다.
- OAuth 동의 화면이 **테스트(Testing)** 상태면 '테스트 사용자'에 넣은 Google 계정(최대 100명)만 로그인할 수 있습니다. 아무 Google 계정이나 쓰게 하려면 대상(Audience)에서 **앱 게시(프로덕션으로)**를 누릅니다. 이메일·프로필만 요청하므로 Google 심사는 필요 없습니다(앱 이름·로고를 브랜드 인증하기 전에는 동의 화면에 도메인이 보일 수 있음).
- 같은 이메일로 이미 가입한 계정이 있으면 그 계정에 연결됩니다. 그 계정이 아직 이메일 확인 전이었다면, 남이 미리 가입해 둔 것일 수 있어 비밀번호와 다른 기기 로그인을 지웁니다(필요하면 '비밀번호를 잊으셨나요?'로 다시 정함).
- `NOTE_ALLOW_SIGNUP=false` 면 Google로도 새 계정은 만들어지지 않고, 이미 있는 계정에만 로그인됩니다.
- 데스크톱·휴대폰 앱은 기본 브라우저에서 Google 로그인을 하고, 브라우저 확인 화면의 4글자 코드가 앱에 보이는 코드와 같을 때 **네, 로그인합니다**를 누르면 앱이 로그인됩니다.

### 캘린더 연결 (구글·아웃룩 양방향)

캘린더 화면 위 **다른 캘린더 → 구글 캘린더 연결 / 아웃룩 캘린더 연결**로 계정을 붙이면, 서버가 15분마다(`NOTE_CALSYNC_MINUTES`) 그 계정의 기본 캘린더와 note 일정을 양쪽으로 맞춥니다. 키가 없으면 연결 단추 대신 안내가 나오고, 구독 주소(.ics)·.ics 가져오기는 키 없이 그대로 됩니다.

**구글 캘린더** (Google 로그인과 같은 OAuth 클라이언트를 씁니다)
1. Google Cloud 콘솔 → API 및 서비스 → 라이브러리에서 **Google Calendar API**를 사용 설정합니다.
2. OAuth 클라이언트의 **승인된 리디렉션 URI**에 `NOTE_PUBLIC_URL` 뒤에 `/api/calsync/callback` 을 붙인 주소를 하나 더 넣습니다. 예) `https://note.example.com/api/calsync/callback`
3. OAuth 동의 화면 → 데이터 액세스(범위)에 `.../auth/calendar.events` 를 추가합니다.
- 캘린더 범위는 Google이 '민감한 범위'로 봐서, 심사를 받지 않은 앱은 연결할 때 "Google에서 확인하지 않은 앱" 화면이 나옵니다. 본인·지인만 쓰면 **고급 → (앱 이름)(으)로 이동**을 누르면 됩니다(심사 전에는 최대 100명).

**아웃룩 캘린더** (개인 outlook.com·hotmail과 회사·학교 Microsoft 365 계정)
1. [Microsoft Entra 관리 센터](https://entra.microsoft.com) → 앱 등록 → 새 등록. 지원되는 계정 유형은 **모든 조직 디렉터리의 계정 및 개인 Microsoft 계정**.
2. 리디렉션 URI: 플랫폼 **웹**, 주소 `https://note.example.com/api/calsync/callback`.
3. API 권한 → Microsoft Graph → 위임된 권한: `Calendars.ReadWrite`, `offline_access`, `User.Read`, `openid`, `email`.
4. 인증서 및 비밀 → 새 클라이언트 비밀 → 값(Value)을 복사합니다(만료일이 있어 그 전에 새로 만들어 바꿔야 합니다).

| 이름 | 설명 |
|---|---|
| `MS_CLIENT_ID` | 앱 등록의 애플리케이션(클라이언트) ID |
| `MS_CLIENT_SECRET` | 클라이언트 비밀 값 |
| `MS_TENANT` | `common`(기본, 개인·회사 모두) / `consumers` / `organizations` / 회사 테넌트 ID |
| `NOTE_CALSYNC_MINUTES` | 자동으로 맞추는 간격(분, 기본 15). 0이면 '지금 맞추기'를 누를 때만 |

- 양쪽에서 같은 일정을 고쳤으면 나중에 고친 쪽이 남습니다. note에서 새로 만든 일정은 '이 앱에서 만든 새 일정도 여기에 넣기'가 켜진 캘린더 하나에만 들어갑니다(처음 연결한 계정이 기본).
- note의 반복은 '며칠·몇 주·몇 달·몇 년마다'만 표현합니다. 바깥에서 '월·수 반복' 같은 규칙으로 만든 일정은 note에서 반복을 바꾸지 않는 한 원래 규칙이 그대로 남고, 반복 중 한 회만 바꾼 것은 note에 따로 보이지 않습니다.
- 연결을 끊어도 이미 가져온 일정은 note에 남습니다.

### 메일을 안 쓸 때 (기본)

메일 서버가 없어도 모든 기능이 됩니다. 확인 메일·비밀번호 재설정 메일은 **서버 로그**에 링크로 찍힙니다.

```bash
docker compose logs note | grep -A4 "제목:"
```

로그의 링크를 직접 열거나 그 사람에게 전달하면 됩니다. 아니면 관리 명령으로 바로 처리하세요.

```bash
docker compose exec note python -m app.cli confirm friend@example.com       # 이메일 확인 처리
docker compose exec note python -m app.cli set-password me@example.com      # 비밀번호 바꾸기
```

> 이메일 확인은 **공유받기**에만 필요합니다. 남의 이메일로 가입해 그 사람에게 온 공유를 가로채지 못하게 하려는 것입니다.
> 로그인·동기화는 확인 전에도 됩니다.

### 메일을 쓸 때 (Gmail 예)

1. 구글 계정 → 보안 → 2단계 인증을 켜고 **앱 비밀번호**를 만듭니다.
2. `server/.env`:

   ```
   NOTE_PUBLIC_URL=https://note.example.com
   SMTP_HOST=smtp.gmail.com
   SMTP_PORT=587
   SMTP_SECURITY=starttls
   SMTP_USER=내주소@gmail.com
   SMTP_PASSWORD=앱비밀번호16자리
   ```

3. `docker compose up -d`

### 메일로 노트 넣기 (선택)

사람마다 `note+코드@도메인` 주소가 생기고, 그 주소로 보낸 메일이 노트가 됩니다(제목 끝 `@노트북 #태그`, 첨부 포함). 서버는 메일함 하나를 5분마다 읽고 처리한 메일은 지웁니다.

1. 노트 전용 메일 계정을 하나 만듭니다(예: Gmail `내노트받기@gmail.com`). Gmail은 `+` 별칭이 같은 메일함으로 옵니다.
2. 그 계정에서 IMAP을 켜고 **앱 비밀번호**를 만듭니다.
3. `server/.env`:

   ```
   NOTE_MAILIN_ADDRESS=내노트받기@gmail.com
   NOTE_MAILIN_IMAP_HOST=imap.gmail.com
   NOTE_MAILIN_IMAP_USER=내노트받기@gmail.com
   NOTE_MAILIN_IMAP_PASSWORD=앱비밀번호16자리
   # NOTE_MAILIN_MINUTES=5
   ```

4. `docker compose up -d` 뒤 앱 **환경설정 → 연결**에 내 주소가 보입니다. 주소가 새어 나갔으면 같은 곳에서 새로 만드세요.

> 노트 전용 메일함을 권합니다. 서버는 최근 7일 메일 중 받는 주소(+코드)가 맞는 메일만 노트로 만들고 지우며, 다른 메일과 읽음 여부는 건드리지 않습니다. 세 번 처리하지 못한 메일은 지우지 않고 남겨 둡니다(서버 로그에 기록).

### 외부 AI 연결 (MCP)

설정할 것은 없습니다. 각 사람이 앱 **환경설정 → 연결**에서 토큰을 만들고 `https://<서버>/mcp`를 Claude 데스크톱·Claude Code 같은 도구에 넣습니다. Cloudflare Tunnel 뒤에서도 그대로 됩니다(같은 주소의 `/mcp`). 토큰은 서버에 해시로만 남고, 그 사람이 언제든 지울 수 있습니다.

---

## 밖에서 접속하기 (HTTPS)

집 안 와이파이에서만 쓸 거면 `http://IP:8000` 으로 충분합니다. 밖에서도 쓰려면 HTTPS가 필요합니다
(비밀번호가 오가므로 공유기 포트만 열어 `http`로 공개하지 마세요). 셋 중 하나를 고르세요.

1. **Tailscale (가장 쉬움, 나만 쓸 때)**: Pi와 휴대폰·노트북에 Tailscale을 깔면 어디서든 `http://pi이름:8000` 으로 접속됩니다. 공유 링크는 Tailscale에 들어온 사람만 열 수 있습니다.
2. **Cloudflare Tunnel (도메인이 있을 때, 포트 개방 없이)**: `cloudflared tunnel` 로 `https://note.내도메인` → `http://localhost:8000` 연결. `NOTE_PUBLIC_URL` 을 그 주소로.
3. **Caddy + 공유기 포트 포워딩 (도메인이 있을 때)**: 공유기에서 80·443 → Pi. Caddy가 인증서를 자동으로 받습니다.

   ```
   # /etc/caddy/Caddyfile
   note.example.com {
       reverse_proxy localhost:8000
   }
   ```

### 인터넷에 공개하기 전에 (보안 체크리스트)

`https://내도메인` 으로 누구나 접속할 수 있게 되면 아래를 꼭 맞춰 두세요.

1. **가입 막기**: 쓸 계정을 다 만든 뒤 `NOTE_ALLOW_SIGNUP=false`. 열어 두면 모르는 사람이 가입해 Pi의 디스크를 채울 수 있습니다.
2. **용량 한도**: `NOTE_USER_QUOTA_MB=2048` 처럼 계정마다 첨부 용량을 정하세요. '링크로 편집' 공유를 켠 노트에는 링크를 아는 누구나 첨부를 올릴 수 있고, 그 용량은 노트 주인 몫입니다.
3. **실제 접속 IP**: Cloudflare Tunnel은 Pi 안에서 서버에 접속하므로, 그대로 두면 모든 사람이 같은 IP로 보입니다. 그러면 누군가 로그인을 30번 틀리는 것만으로 15분 동안 **모두의** 로그인이 막힙니다. `server/.env` 에 다음을 넣으세요.

   ```
   NOTE_PUBLIC_URL=https://note.내도메인
   NOTE_CLIENT_IP_HEADER=CF-Connecting-IP
   ```

   `CF-Connecting-IP` 는 Cloudflare가 매번 새로 채우는 값이라 바깥에서 위조할 수 없습니다. 단, 서버 포트(8000)에 터널을 거치지 않고 닿을 수 있으면 위조할 수 있으니, 기본 설정(`127.0.0.1:8000`, Pi 안에서만)을 그대로 두세요. `NOTE_BIND=0.0.0.0` 으로 열면 집 안 기기는 IP를 꾸밀 수 있습니다. `FORWARDED_ALLOW_IPS=*` 는 쓰지 마세요(아무나 IP를 꾸밀 수 있음).
4. **AI 요금**: 기본은 각 계정이 자기 키를 넣어 자기 요금으로 씁니다(위 '계정별 AI 키'). 서버에 `ANTHROPIC_API_KEY`를 넣었다면 키 없는 계정은 서버 주인 요금으로 쓰며, 이메일을 확인한 계정만, 계정마다 하루 `NOTE_AI_DAILY_LIMIT` 번까지입니다. 메일 서버가 없으면 `python -m app.cli confirm 이메일` 로 확인 처리합니다. `ai-secret.key`(또는 `NOTE_SECRET_KEY`)는 DB 백업과 따로 보관하세요.
5. **HTTPS**: `NOTE_PUBLIC_URL` 이 `https://` 로 시작하면 서버가 HSTS(앞으로 https로만 접속) 머리글을 붙입니다. Cloudflare의 'Always Use HTTPS'도 켜 두세요.
6. **API 문서**: `NOTE_PUBLIC_URL` 이 `https://` 로 시작하면 `/api/docs`·`/api/openapi.json` 은 꺼집니다(개발용 http 서버에서만 보임).
7. **서버 로그**: 접속 기록에 공유 링크·캘린더 구독 주소가 남습니다. 로그 파일을 남에게 보내지 마세요.

---

## 백업

노트는 DB 파일 하나(`/data/note.db`)에, 첨부한 이미지·파일은 `/data/files/` 폴더에 있습니다. 둘 다 챙기세요.
서버를 멈추지 않고 DB를 파일 하나로 복사하고, 첨부 폴더를 통째로 꺼냅니다.

```bash
docker compose exec note python -m app.cli backup /data/backup.db
docker compose cp note:/data/backup.db ./note-backup-$(date +%F).db
docker compose cp note:/data/files ./note-files-$(date +%F)
```

첨부는 내용의 MD5로 이름이 붙어 한 번 저장되면 바뀌지 않으므로, 매번 통째로 복사하는 대신 `rsync` 로 새 파일만 옮겨도 됩니다.

매일 하려면 `crontab -e` 에 다음을 넣습니다(경로는 저장소 위치에 맞게).

```
0 4 * * * cd /home/pi/note && docker compose exec -T note python -m app.cli backup /data/backup.db && docker compose cp note:/data/backup.db /home/pi/note-backups/note-$(date +\%F).db
```

되돌리기: 서버를 멈추고(`docker compose stop`) 백업 파일을 `/data/note.db` 로, 첨부 폴더를 `/data/files` 로 넣은 뒤 다시 켭니다.

### 매일 자동 백업 스크립트

`deploy/note-backup.sh` 가 DB 사본(최근 7개), 첨부, `ai-secret.key` 를 한 폴더에 모읍니다. 자동 업데이트와 같은 잠금을 써서 겹치지 않습니다.

```bash
sudo crontab -e
# 맨 아래에 (경로는 저장소 위치에 맞게)
0 4 * * * /home/gwang/note/deploy/note-backup.sh /home/gwang/note-backups >> /var/log/note-backup.log 2>&1
```

데이터를 USB에 두었다면 백업은 SD카드(위 폴더)에 쌓여 한쪽이 망가져도 남습니다.

## 데이터를 USB 등 다른 디스크에 두기

기본 데이터는 Docker 볼륨 `note-data`(SD카드)에 있습니다. 저장소 맨 위 `.env` 에 `NOTE_DATA=/mnt/note-usb/data` 처럼 폴더를 적으면 그 폴더를 `/data` 로 씁니다.
폴더 주인은 컨테이너 계정(uid 10001)이어야 합니다. 디스크를 `/etc/fstab` 에 `nofail` 로 넣어 두면 USB가 빠져도 Pi는 부팅되고, 서버는 쓸 수 없는 빈 폴더 때문에 뜨지 않습니다(SD에 새 데이터가 생기지 않음). 이때 Docker가 SD카드 쪽에 root 소유의 빈 `/mnt/note-usb/data` 폴더를 만드는데, USB를 다시 꽂고 `docker compose stop note; sudo rmdir /mnt/note-usb/data; sudo mount -a; ./deploy/note-up.sh` 하면 됩니다.
옮기는 순서: 자동 업데이트 타이머 멈춤 → `docker compose stop note` → `sudo rsync -aHX /var/lib/docker/volumes/note_note-data/_data/ /mnt/note-usb/data/` → `.env` 에 `NOTE_DATA` → `./deploy/note-up.sh` → 타이머 다시 켬. 예전 볼륨은 며칠 확인한 뒤 `docker volume rm note_note-data` 로 지웁니다.

## 첨부 파일

- 파일 하나는 25 MB까지(`NOTE_MAX_FILE_MB`), 계정마다 쓸 수 있는 용량은 기본 무제한입니다(`NOTE_USER_QUOTA_MB`로 제한).
- 노트 기록(이전 버전)은 DB 안에 남습니다. 같은 노트는 10분 간격(`NOTE_VERSION_MINUTES`), 노트마다 최근 50개(`NOTE_VERSION_KEEP`, 0이면 끔)까지 두고, 이전 버전에 든 첨부는 정리하지 않습니다.
- 노트를 영구 삭제하면 다른 노트에 없는 첨부는 디스크에서도 지웁니다. 그래도 남은 것(넣었다가 바로 지운 그림 등)은 `gc-files` 명령으로 정리합니다.
- Caddy·Cloudflare Tunnel 뒤에 둘 때 올리기 크기 제한이 25 MB보다 작지 않은지 확인하세요(둘 다 기본값은 넉넉합니다).

## 관리 명령 모음

```bash
docker compose exec note python -m app.cli list-users
docker compose exec note python -m app.cli create-user 이메일
docker compose exec note python -m app.cli set-password 이메일     # 모든 기기 로그아웃됨
docker compose exec note python -m app.cli confirm 이메일
docker compose exec note python -m app.cli delete-user 이메일      # 노트까지 모두 삭제
docker compose exec note python -m app.cli backup /data/backup.db
docker compose exec note python -m app.cli gc-files               # 어느 노트에도 없는 첨부 정리
```

API 문서는 개발용 서버(`NOTE_PUBLIC_URL` 이 https가 아닐 때)의 `/api/docs` 에서 볼 수 있습니다.
