"""환경 변수로 받는 설정. 모두 기본값이 있어 아무것도 안 넣어도 뜬다."""
from __future__ import annotations

import os
from dataclasses import dataclass, field
from pathlib import Path


def _bool(name: str, default: bool) -> bool:
    v = os.environ.get(name)
    if v is None or v == "":
        return default
    return v.strip().lower() in ("1", "true", "yes", "on")


@dataclass(frozen=True)
class Settings:
    # SQLite 파일 위치. Docker에서는 /data 볼륨에 둔다.
    database: Path = field(default_factory=lambda: Path(os.environ.get("NOTE_DB", "./data/note.db")))
    # 앱 주소. 확인·재설정 메일의 링크가 이 주소로 돌아온다. 비우면 요청이 들어온 주소를 쓴다.
    public_url: str = field(default_factory=lambda: os.environ.get("NOTE_PUBLIC_URL", "").rstrip("/"))
    # 빌드한 프런트(dist) 위치. 있으면 같은 주소에서 화면도 내준다.
    static_dir: Path | None = field(default_factory=lambda: Path(p) if (p := os.environ.get("NOTE_STATIC_DIR")) else None)
    # 새 가입 허용 (혼자 또는 가족만 쓸 거면 계정을 만든 뒤 false로)
    allow_signup: bool = field(default_factory=lambda: _bool("NOTE_ALLOW_SIGNUP", True))
    # 메일 확인 없이 가입한 이메일을 '확인됨'으로 둔다. 가입을 믿을 만한 사람만 할 수 있을 때만 켜세요.
    auto_confirm: bool = field(default_factory=lambda: _bool("NOTE_AUTO_CONFIRM_EMAIL", False))
    # 개발용: 다른 주소(Vite 개발 서버 등)에서 부르는 것을 허용할 출처, 쉼표로 구분
    cors_origins: tuple[str, ...] = field(
        default_factory=lambda: tuple(o.strip() for o in os.environ.get("NOTE_CORS_ORIGINS", "").split(",") if o.strip())
    )
    # 실제 접속 IP를 담은 머리글. Cloudflare Tunnel 뒤면 CF-Connecting-IP (Cloudflare가 매번 새로 채워 위조할 수 없음).
    # 비우면 uvicorn --proxy-headers(FORWARDED_ALLOW_IPS)가 정한 주소를 쓴다. 서버 포트가 터널 밖에 열려 있으면 위조될 수 있으니
    # 이 값을 쓸 때는 8000 포트를 127.0.0.1에만 열어 두세요.
    client_ip_header: str = field(default_factory=lambda: os.environ.get("NOTE_CLIENT_IP_HEADER", "").strip().lower())
    # 로그인·메일 요청 횟수 제한 (테스트에서만 끈다)
    rate_limit: bool = field(default_factory=lambda: _bool("NOTE_RATE_LIMIT", True))
    # 첨부 파일을 둘 폴더. 비우면 DB 파일 옆의 files/ (Docker에서는 /data/files)
    files_dir: Path | None = field(default_factory=lambda: Path(p) if (p := os.environ.get("NOTE_FILES_DIR")) else None)
    # 첨부 파일 하나의 최대 크기(MB). 화면의 한도(25 MB)와 맞춘다.
    max_file_mb: int = field(default_factory=lambda: int(os.environ.get("NOTE_MAX_FILE_MB", "25")))
    # 계정 하나가 쓸 수 있는 첨부 용량(MB). 0이면 제한 없음(디스크가 허락하는 만큼).
    user_quota_mb: int = field(default_factory=lambda: int(os.environ.get("NOTE_USER_QUOTA_MB", "0")))
    # 노트 기록: 같은 노트는 이 간격(분)마다 한 번만 이전 버전을 남긴다. 0이면 고칠 때마다.
    version_minutes: int = field(default_factory=lambda: int(os.environ.get("NOTE_VERSION_MINUTES", "10")))
    # 노트 하나에 남길 이전 버전 수. 0이면 노트 기록을 끈다.
    version_keep: int = field(default_factory=lambda: int(os.environ.get("NOTE_VERSION_KEEP", "50")))
    # 로그인 유지 기간(일). 쓸 때마다 연장된다.
    session_days: int = field(default_factory=lambda: int(os.environ.get("NOTE_SESSION_DAYS", "60")))

    # ───── AI (6단계). 키가 없으면 AI 기능은 꺼지고 화면에도 버튼이 나오지 않는다. ─────
    # anthropic(기본, ANTHROPIC_API_KEY가 있을 때) / off. fake는 테스트 전용.
    ai_provider: str = field(
        default_factory=lambda: (os.environ.get("NOTE_AI_PROVIDER", "") or ("anthropic" if os.environ.get("ANTHROPIC_API_KEY") else "off")).strip().lower()
    )
    anthropic_api_key: str = field(default_factory=lambda: os.environ.get("ANTHROPIC_API_KEY", ""))
    # 쓸 Claude 모델
    ai_model: str = field(default_factory=lambda: os.environ.get("NOTE_AI_MODEL", "claude-opus-5-5"))
    # 계정 하나가 하루에 쓸 수 있는 AI 요청 수 (요금 폭주 방지). 0이면 제한 없음.
    ai_daily_limit: int = field(default_factory=lambda: int(os.environ.get("NOTE_AI_DAILY_LIMIT", "200")))
    # 사진·PDF를 올리면 자동으로 글자 인식(검색용). 첨부마다 요금이 들어 기본은 끔 — 끄면 첨부의 '글자 인식' 버튼으로.
    ai_auto_ocr: bool = field(default_factory=lambda: _bool("NOTE_AI_AUTO_OCR", False))
    # 녹음 전사(받아쓰기): OpenAI 호환 /audio/transcriptions 주소. 비우면 전사는 꺼진다.
    # 예: https://api.openai.com/v1 , 집 안 whisper 서버 http://192.168.0.20:8000/v1
    stt_url: str = field(default_factory=lambda: os.environ.get("NOTE_STT_URL", "").rstrip("/"))
    stt_key: str = field(default_factory=lambda: os.environ.get("NOTE_STT_KEY", ""))
    stt_model: str = field(default_factory=lambda: os.environ.get("NOTE_STT_MODEL", "whisper-1"))
    # 의미 검색·관련 노트: OpenAI 호환 /embeddings 주소(예: https://api.openai.com/v1, https://api.voyageai.com/v1).
    # 비우면 서버 안에서 가벼운 글자 조각(n-gram) 비교로 대신한다 — 키 없이 되지만 뜻보다는 표현이 비슷한 노트를 찾는다.
    embed_url: str = field(default_factory=lambda: os.environ.get("NOTE_EMBED_URL", "").rstrip("/"))
    embed_key: str = field(default_factory=lambda: os.environ.get("NOTE_EMBED_KEY", ""))
    embed_model: str = field(default_factory=lambda: os.environ.get("NOTE_EMBED_MODEL", "text-embedding-3-small"))

    # ───── 계정별 AI 키 (각자 자기 Claude·OpenAI·Gemini·직접 주소 키를 넣어 자기 요금으로 씀) ─────
    # 사용자가 환경설정 → AI 기능에서 자기 키를 넣을 수 있게 할지
    ai_user_keys: bool = field(default_factory=lambda: _bool("NOTE_AI_USER_KEYS", True))
    # true면 서버 키(ANTHROPIC_API_KEY·NOTE_STT_URL·NOTE_EMBED_URL)를 아무에게도 빌려주지 않고, 자기 키를 넣은 계정만 AI를 쓴다
    ai_require_user_key: bool = field(default_factory=lambda: _bool("NOTE_AI_REQUIRE_USER_KEY", False))
    # 사용자 키를 암호화하는 비밀 값(아무 긴 글자). 비우면 DB 옆에 ai-secret.key 파일을 만들어 쓴다(DB 백업에는 들어가지 않음).
    # 이 값을 잃으면 저장된 키는 못 풀어 사용자가 다시 넣어야 한다.
    secret_key: str = field(default_factory=lambda: os.environ.get("NOTE_SECRET_KEY", ""))
    # '직접 주소' AI 서버로 허용할 내부 주소(쉼표로). 이름(ollama.local) 또는 대역(192.168.0.0/24). 기본은 공인 https 주소만.
    ai_url_allowlist: str = field(default_factory=lambda: os.environ.get("NOTE_AI_URL_ALLOWLIST", "").strip())
    # 계정 하나가 1분에 보낼 수 있는 AI 요청 수 (자기 키·서버 키 모두)
    ai_user_rpm: int = field(default_factory=lambda: int(os.environ.get("NOTE_AI_USER_RPM", "20")))
    # ───── Gemini 무료(기본 키): 서버 주인이 넣은 무료 등급 Gemini 키 하나를, 안내에 동의한 계정이 같이 쓴다 ─────
    # Google AI Studio(https://aistudio.google.com/apikey)에서 결제를 연결하지 않은 프로젝트로 만든 키. 비우면 선택지가 꺼진다.
    # 키는 서버 안에서만 쓰고 어떤 응답에도 나가지 않는다. 무료 등급은 입력이 Google 제품 개선에 쓰일 수 있다.
    gemini_free_key: str = field(default_factory=lambda: os.environ.get("NOTE_GEMINI_FREE_KEY", "").strip())
    # 무료 등급에서 쓸 모델 (AI Studio의 rate-limit 화면에서 무료로 열린 모델로 바꿀 수 있음)
    gemini_free_model: str = field(default_factory=lambda: os.environ.get("NOTE_GEMINI_FREE_MODEL", "gemini-3.1-flash-lite").strip())
    # 계정 하나가 하루에 쓸 수 있는 요청 수 (여럿이 나눠 쓰므로 작게)
    gemini_free_user_daily: int = field(default_factory=lambda: int(os.environ.get("NOTE_GEMINI_FREE_USER_DAILY", "30")))
    # 서버 전체가 하루에 쓸 수 있는 요청 수 (무료 등급 하루 한도보다 작게). 0이면 제한 없음
    gemini_free_daily: int = field(default_factory=lambda: int(os.environ.get("NOTE_GEMINI_FREE_DAILY", "500")))
    # 서버 전체가 1분에 보낼 수 있는 요청 수 (무료 등급 분당 한도보다 작게). 0이면 제한 없음
    gemini_free_rpm: int = field(default_factory=lambda: int(os.environ.get("NOTE_GEMINI_FREE_RPM", "8")))
    # (코드 안에서만) 받아쓰기·임베딩 주소가 사용자가 넣은 것이면 True — 내부 주소 검사를 거쳐 나간다
    ai_user_net: bool = False

    # Google 로그인. Google Cloud 콘솔에서 만든 OAuth '웹 애플리케이션' 클라이언트의 ID와 비밀.
    # 둘 다 있어야 켜지고, 승인된 리디렉션 URI에 <NOTE_PUBLIC_URL>/api/auth/google/callback 을 넣어야 한다.
    google_client_id: str = field(default_factory=lambda: os.environ.get("GOOGLE_CLIENT_ID", "").strip())
    google_client_secret: str = field(default_factory=lambda: os.environ.get("GOOGLE_CLIENT_SECRET", "").strip())

    # 아웃룩 캘린더 연결(양방향). Microsoft Entra 앱 등록의 클라이언트 ID·비밀. 둘 다 있어야 켜진다.
    # 리디렉션 URI: <NOTE_PUBLIC_URL>/api/calsync/callback (구글 캘린더 연결도 같은 주소를 Google 클라이언트에 추가)
    ms_client_id: str = field(default_factory=lambda: os.environ.get("MS_CLIENT_ID", "").strip())
    ms_client_secret: str = field(default_factory=lambda: os.environ.get("MS_CLIENT_SECRET", "").strip())
    # common(개인·회사 계정 모두) / consumers / organizations / 회사 테넌트 ID
    ms_tenant: str = field(default_factory=lambda: os.environ.get("MS_TENANT", "common").strip() or "common")
    # 연결한 구글·아웃룩 캘린더를 자동으로 맞추는 간격(분). 0이면 '지금 맞추기'를 눌렀을 때만.
    calsync_minutes: int = field(default_factory=lambda: int(os.environ.get("NOTE_CALSYNC_MINUTES", "15")))

    # 메일로 노트 넣기: 받는 주소(note@도메인 → 사람마다 note+코드@도메인)와 그 메일함(IMAP) 또는 .eml 폴더
    mailin_address: str = field(default_factory=lambda: os.environ.get("NOTE_MAILIN_ADDRESS", "").strip())
    mailin_imap_host: str = field(default_factory=lambda: os.environ.get("NOTE_MAILIN_IMAP_HOST", "").strip())
    mailin_imap_port: int = field(default_factory=lambda: int(os.environ.get("NOTE_MAILIN_IMAP_PORT", "993")))
    mailin_imap_user: str = field(default_factory=lambda: os.environ.get("NOTE_MAILIN_IMAP_USER", "").strip())
    mailin_imap_password: str = field(default_factory=lambda: os.environ.get("NOTE_MAILIN_IMAP_PASSWORD", ""))
    mailin_dir: str = field(default_factory=lambda: os.environ.get("NOTE_MAILIN_DIR", "").strip())
    mailin_minutes: int = field(default_factory=lambda: int(os.environ.get("NOTE_MAILIN_MINUTES", "5")))

    # 메일 (SMTP). 비우면 메일 대신 서버 로그에 링크를 남긴다.
    smtp_host: str = field(default_factory=lambda: os.environ.get("SMTP_HOST", ""))
    smtp_port: int = field(default_factory=lambda: int(os.environ.get("SMTP_PORT", "587")))
    smtp_user: str = field(default_factory=lambda: os.environ.get("SMTP_USER", ""))
    smtp_password: str = field(default_factory=lambda: os.environ.get("SMTP_PASSWORD", ""))
    smtp_from: str = field(default_factory=lambda: os.environ.get("SMTP_FROM", "") or os.environ.get("SMTP_USER", ""))
    # starttls(587) / ssl(465) / none
    smtp_security: str = field(default_factory=lambda: os.environ.get("SMTP_SECURITY", "starttls").lower())
    # 테스트·점검용: 보낸 메일을 이 파일에 한 줄씩(JSON) 남긴다
    mail_outbox: Path | None = field(default_factory=lambda: Path(p) if (p := os.environ.get("NOTE_MAIL_OUTBOX")) else None)


def load() -> Settings:
    return Settings()
