"""속도 제한기가 오래된 키를 지우는지 (2차 보안 점검)"""


def test_rate_limiter_forgets_old_keys(monkeypatch):
    from app import deps

    now = [1000.0]
    monkeypatch.setattr(deps.time, "monotonic", lambda: now[0])
    rl = deps.RateLimiter(3, 60)
    try:
        # 막혔는지 묻기만 해서는 키가 생기지 않는다
        assert not rl.blocked("never@x.com") and "never@x.com" not in rl.hits
        for i in range(5000):
            rl.check(f"user{i}@x.com")
        assert len(rl.hits) == 5000
        now[0] += 61
        for i in range(rl._next - len(rl.hits) + 1):
            rl.check(f"new{i}@x.com")
        # 쌓인 키가 기준을 넘는 순간 창이 지난 옛 키는 지워지고 새 키만 남는다
        assert rl.hits and not any(k.startswith("user") for k in rl.hits)
        # 막기는 그대로
        for _ in range(3):
            rl.check("same")
        import pytest
        from fastapi import HTTPException
        with pytest.raises(HTTPException):
            rl.check("same")
        now[0] += 61
        rl.check("same")
    finally:
        deps.ALL_LIMITERS.remove(rl)
