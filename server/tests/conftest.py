import json
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import auth  # noqa: E402
from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402


@pytest.fixture
def make_client(tmp_path):
    def make(**kw) -> TestClient:
        auth.reset_limits()
        outbox = tmp_path / "outbox.jsonl"
        s = Settings(database=tmp_path / "note.db", mail_outbox=outbox, **kw)
        c = TestClient(create_app(s))
        c.outbox = outbox  # type: ignore[attr-defined]
        return c

    return make


@pytest.fixture
def client(make_client):
    return make_client()


def last_link(client, param: str) -> str:
    lines = client.outbox.read_text(encoding="utf-8").strip().splitlines()
    body = json.loads(lines[-1])["body"]
    return body.split(f"?{param}=")[1].split()[0]
