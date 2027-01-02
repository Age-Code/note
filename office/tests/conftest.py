import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).parents[1]))
from app.config import Settings  # noqa: E402
from app.main import create_app  # noqa: E402

TOKENS = {"muse": "m" * 64, "pickle": "p" * 64}


@pytest.fixture
def make(tmp_path):
    def _make(**kw):
        app = create_app(Settings(db=str(tmp_path / "office.db"), tokens=TOKENS, **kw))
        return tuple(TestClient(app, headers={"Authorization": f"Bearer {TOKENS[a]}"}) for a in ("muse", "pickle"))
    return _make


@pytest.fixture
def pair(make):
    muse, pickle = make()
    assert muse.post("/api/rooms", json={"room_id": "alpha", "room_name": "Alpha"}).status_code == 201
    return muse, pickle
