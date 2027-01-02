"""설정은 환경변수로만 받는다. 토큰이 없거나 약하면 뜨지 않는다."""
import os
from dataclasses import dataclass
from typing import Mapping

# 방에 들어오는 AI. 이 중 RELAY만 사람(user) 이름으로 글을 대신 보내고 방을 만들 수 있다.
AGENTS = ("muse", "pickle")
RELAY = "muse"


@dataclass(frozen=True)
class Settings:
    db: str
    tokens: dict[str, str]  # AI 이름 -> 토큰
    ai_turn_limit: int = 6  # 사람 글 없이 AI끼리 이어 갈 수 있는 횟수(방마다)
    hourly_limit: int = 120  # AI 하나가 한 시간에 올릴 수 있는 글·작업 수(대리 전송 포함)
    task_stale_minutes: int = 15  # 가져간 작업이 이만큼 멈춰 있으면 그 AI를 다시 깨운다


def load(env: Mapping[str, str] = os.environ) -> Settings:
    tokens = {a: env.get(f"{a.upper()}_API_TOKEN", "").strip() for a in AGENTS}
    for agent, token in tokens.items():
        if len(token) < 32 or not token.isascii():
            raise SystemExit(f"{agent.upper()}_API_TOKEN 이 없거나 너무 짧습니다(32자 이상). ./setup.sh 로 만드세요.")
    if len(set(tokens.values())) != len(tokens):
        raise SystemExit("AI마다 서로 다른 토큰을 써야 합니다.")
    return Settings(
        db=env.get("OFFICE_DB", "/data/office.db"),
        tokens=tokens,
        ai_turn_limit=max(1, int(env.get("OFFICE_AI_TURN_LIMIT") or 6)),
        hourly_limit=max(1, int(env.get("OFFICE_HOURLY_LIMIT") or 120)),
    )
