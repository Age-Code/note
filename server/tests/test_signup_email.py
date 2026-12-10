"""가입 이메일 형식 (2차 보안 점검): 새 가입만 엄격하게, 이미 있는 계정은 그대로"""
import sqlite3

import pytest

from test_auth import signup


@pytest.mark.parametrize("email", ["<script>@x.com", 'a"b@x.com', "a,b@x.com", "a;b@x.com", "a@x..com", "a@-x.com", "a@x_y.com", "a(b)@x.com"])
def test_odd_signup_email_rejected(client, email):
    r = client.post("/api/auth/signup", json={"email": email, "password": "secret123"})
    assert r.status_code == 422


@pytest.mark.parametrize("email", ["first.last+tag@sub.example.co.kr", "o'brien@x.com", "홍길동@한국.kr", "a_b-c@x-y.com"])
def test_normal_signup_email_ok(client, email):
    r = client.post("/api/auth/signup", json={"email": email, "password": "secret123"})
    assert r.status_code == 200, r.text


def test_old_odd_account_can_still_log_in_and_reset(client, tmp_path):
    signup(client, "old@x.com")
    with sqlite3.connect(tmp_path / "note.db") as c:
        c.execute("update users set email = '<old>@x.com' where email = 'old@x.com'")
    assert client.post("/api/auth/login", json={"email": "<old>@x.com", "password": "secret123"}).status_code == 200
    assert client.post("/api/auth/reset", json={"email": "<old>@x.com"}).status_code == 200
