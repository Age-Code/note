from datetime import datetime, timezone

import pytest
from fastapi import HTTPException

from app import diary
from test_auth import h, signup


@pytest.fixture(autouse=True)
def fresh(monkeypatch):
    for c in (diary._weather_cache, diary._place_cache, diary._geo_cache):
        c.d.clear()
    monkeypatch.setattr(diary.time, "sleep", lambda s: None)


def hourly(day: str, temps, codes):
    return {"hourly": {"time": [f"{day}T{h:02d}:00" for h in range(24)], "temperature_2m": temps, "weather_code": codes}}


def test_weather_picks_hour_and_uses_archive_for_old_dates(monkeypatch):
    urls = []

    def fake(url):
        urls.append(url)
        return hourly("2024-08-01", [20 + h * 0.5 for h in range(24)], [0] * 5 + [61] + [3] * 18)

    monkeypatch.setattr(diary, "get_json", fake)
    t = int(datetime(2024, 8, 1, 5, 40, tzinfo=timezone.utc).timestamp() * 1000)
    out = diary.weather(36.04, 129.37, t, now=datetime(2026, 12, 21, tzinfo=timezone.utc))
    assert out == {"code": 61, "tempC": 22.5, "at": "2024-08-01T05:00Z"}
    assert urls[0].startswith(diary.ARCHIVE) and "start_date=2024-08-01" in urls[0] and "timezone=GMT" in urls[0]
    # 같은 곳·시간은 다시 묻지 않는다
    diary.weather(36.04, 129.37, t + 60_000, now=datetime(2026, 12, 21, tzinfo=timezone.utc))
    assert len(urls) == 1


def test_weather_recent_uses_forecast_and_falls_back_on_missing_values(monkeypatch):
    urls = []

    def fake(url):
        urls.append(url)
        temps = [None] * 24
        temps[9] = 3.04
        return hourly("2026-12-20", temps, [1] * 24)

    monkeypatch.setattr(diary, "get_json", fake)
    t = int(datetime(2026, 12, 20, 12, tzinfo=timezone.utc).timestamp() * 1000)
    out = diary.weather(36.0, 129.3, t, now=datetime(2026, 12, 21, tzinfo=timezone.utc))
    assert urls[0].startswith(diary.FORECAST) and out["tempC"] == 3.0 and out["at"] == "2026-12-20T09:00Z"


def test_weather_far_future_refused():
    t = int(datetime(2027, 6, 1, tzinfo=timezone.utc).timestamp() * 1000)
    with pytest.raises(diary.LookupError_):
        diary.weather(36.0, 129.3, t, now=datetime(2026, 12, 21, tzinfo=timezone.utc))


def test_short_name():
    assert diary.short_name({"city": "포항시", "borough": "북구", "quarter": "장성동", "country": "대한민국"}) == "포항 장성동"
    assert diary.short_name({"city": "서울특별시", "suburb": "종로구"}, "경복궁") == "서울 종로구 경복궁"
    assert diary.short_name({"county": "제주시", "village": "애월읍"}) == "제주 애월읍"
    assert diary.short_name({"country": "日本"}) == "日本"


def test_endpoints(client, monkeypatch):
    t = signup(client)["token"]
    seen = []

    def fake(url):
        seen.append(url)
        if "/reverse" in url:
            return {"category": "tourism", "name": "영일대", "display_name": "영일대, 두호동, 북구, 포항시", "address": {"city": "포항시", "quarter": "두호동"}}
        if "/search" in url:
            return [{"lat": "36.05", "lon": "129.37", "name": "영일대해수욕장", "display_name": "영일대해수욕장, 포항시", "address": {"city": "포항시"}}, {"lat": "bad"}]
        return hourly("2025-01-01", [1.0] * 24, [0] * 24)

    monkeypatch.setattr(diary, "get_json", fake)
    r = client.get("/api/diary/place", params={"lat": 36.0566, "lng": 129.3786}, headers=h(t))
    assert r.json() == {"name": "포항 두호동 영일대", "full": "영일대, 두호동, 북구, 포항시"}
    assert "accept-language=ko" in seen[-1] and "lat=36.056600" in seen[-1]
    r = client.get("/api/diary/geocode", params={"q": "영일대"}, headers=h(t))
    assert r.json()["results"] == [{"name": "포항 영일대해수욕장", "full": "영일대해수욕장, 포항시", "lat": 36.05, "lng": 129.37}]
    ts = int(datetime(2025, 1, 1, 3, tzinfo=timezone.utc).timestamp() * 1000)
    assert client.get("/api/diary/weather", params={"lat": 36, "lng": 129, "t": ts}, headers=h(t)).json()["code"] == 0
    # 로그인 필요, 좌표 검사
    assert client.get("/api/diary/place", params={"lat": 36, "lng": 129}).status_code == 401
    assert client.get("/api/diary/place", params={"lat": 91, "lng": 129}, headers=h(t)).status_code == 422
    assert client.get("/api/diary/geocode", params={"q": " "}, headers=h(t)).status_code == 422
    for bad in (10**18, -(10**18)):
        assert client.get("/api/diary/weather", params={"lat": 36, "lng": 129, "t": bad}, headers=h(t)).status_code == 422
    assert client.get("/api/diary/weather", params={"lat": "nan", "lng": 129, "t": ts}, headers=h(t)).status_code == 422

    def down(url):
        raise diary.LookupError_("날씨·장소 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.")

    monkeypatch.setattr(diary, "get_json", down)
    r = client.get("/api/diary/place", params={"lat": 35, "lng": 128}, headers=h(t))
    assert r.status_code == 502 and "연결하지 못했습니다" in r.json()["detail"]


def test_nominatim_queue_is_capped(monkeypatch):
    """줄 선 요청이 많으면 서버 작업자를 붙잡지 않고 바로 거절한다"""
    monkeypatch.setattr(diary, "_nomi_waiting", [diary.NOMI_QUEUE_MAX])
    with pytest.raises(diary.Busy, match="몰려"):
        diary._nominatim("/reverse", {})
    with pytest.raises(HTTPException) as ei:
        diary._run(diary._nominatim, "/reverse", {})
    assert ei.value.status_code == 503
    monkeypatch.setattr(diary, "_nomi_waiting", [0])
    monkeypatch.setattr(diary, "get_json", lambda url: {"ok": 1})
    assert diary._nominatim("/reverse", {}) == {"ok": 1}
    assert diary._nomi_waiting == [0]
