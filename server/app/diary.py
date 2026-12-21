"""일기: 날씨·장소 이름 찾기 (브라우저는 이 서버 밖으로 직접 요청하지 못하므로 서버가 대신 묻는다).

GET /api/diary/weather?lat=&lng=&t=   그 시각·그 곳의 날씨 (Open-Meteo, 키 필요 없음)
     → {code, tempC, at}  code는 WMO 날씨 코드. 과거 날씨는 바뀌지 않으므로 앱이 항목에 저장해 다시 묻지 않는다
GET /api/diary/place?lat=&lng=        좌표 → 장소 이름 (OpenStreetMap Nominatim)
     → {name, full}  name은 '포항 장성동'처럼 짧게, full은 전체 주소
GET /api/diary/geocode?q=             장소 이름 → 좌표 후보 (Nominatim)
     → {results: [{name, full, lat, lng}]}

묻는 곳은 정해진 두 곳뿐이라(사용자가 주소를 고를 수 없음) 내부망을 찌를 걱정은 없다.
Nominatim 이용 규칙(초당 1번, 앱 이름 밝히기)을 지키려고 서버 전체에서 1초에 한 번만 보내고 답은 기억해 둔다.
보내는 것은 좌표·검색어·날짜뿐이다 (계정·이메일 등은 보내지 않는다).
"""
from __future__ import annotations

import json
import math
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import OrderedDict
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import APIRouter, Depends, HTTPException

from .deps import RateLimiter, User, current_user

router = APIRouter(prefix="/api/diary")
limit = RateLimiter(300, 60 * 60)

ARCHIVE = "https://archive-api.open-meteo.com/v1/archive"
FORECAST = "https://api.open-meteo.com/v1/forecast"
NOMINATIM = "https://nominatim.openstreetmap.org"
UA = "note-diary/1.0 (self-hosted note app; https://github.com/Age-Code/note)"
TIMEOUT = 10
MAX_BYTES = 1024 * 1024


class LookupError_(Exception):
    """사용자에게 보여 줄 말"""


class Busy(LookupError_):
    """잠시 몰린 것 (바깥 서비스 고장이 아님) → 503"""


def get_json(url: str) -> Any:
    """바깥에 GET 요청 (시험에서는 이 함수를 바꿔 끼운다)"""
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json", "Accept-Language": "ko,en"})
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:  # noqa: S310 — 주소는 위 상수뿐
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        raise LookupError_(f"찾는 서비스가 오류를 돌려주었습니다 ({e.code}).") from None
    except (OSError, ValueError):
        raise LookupError_("날씨·장소 서비스에 연결하지 못했습니다. 잠시 뒤 다시 시도하세요.") from None
    if len(data) > MAX_BYTES:
        raise LookupError_("답이 너무 큽니다.")
    try:
        return json.loads(data)
    except ValueError:
        raise LookupError_("알아볼 수 없는 답이 왔습니다.") from None


class _Cache:
    def __init__(self, size: int):
        self.size, self.d, self.lock = size, OrderedDict(), threading.Lock()

    def get(self, k):
        with self.lock:
            if k in self.d:
                self.d.move_to_end(k)
                return self.d[k]
        return None

    def put(self, k, v):
        with self.lock:
            self.d[k] = v
            self.d.move_to_end(k)
            while len(self.d) > self.size:
                self.d.popitem(last=False)


_weather_cache = _Cache(2000)
_place_cache = _Cache(2000)
_geo_cache = _Cache(500)
_nomi_lock = threading.Lock()
_nomi_last = [0.0]
_nomi_waiting = [0]
_nomi_count_lock = threading.Lock()
# 줄 선 요청이 이보다 많으면 기다리지 않고 거절한다 (줄 선 요청마다 서버 작업자 하나를 붙잡으므로)
NOMI_QUEUE_MAX = 3


def _nominatim(path: str, params: dict[str, Any]) -> Any:
    """초당 1번을 넘지 않게 (서버 전체에서) 줄 세워 보낸다"""
    with _nomi_count_lock:
        if _nomi_waiting[0] >= NOMI_QUEUE_MAX:
            raise Busy("장소 찾기 요청이 몰려 있습니다. 잠시 뒤 다시 시도하세요.")
        _nomi_waiting[0] += 1
    try:
        return _nominatim_now(path, params)
    finally:
        with _nomi_count_lock:
            _nomi_waiting[0] -= 1


def _nominatim_now(path: str, params: dict[str, Any]) -> Any:
    with _nomi_lock:
        wait = _nomi_last[0] + 1.05 - time.monotonic()
        if wait > 0:
            time.sleep(wait)
        try:
            return get_json(f"{NOMINATIM}{path}?{urllib.parse.urlencode(params)}")
        finally:
            _nomi_last[0] = time.monotonic()


def check_coord(lat: float, lng: float) -> None:
    if not (math.isfinite(lat) and math.isfinite(lng)) or not (-90 <= lat <= 90 and -180 <= lng <= 180):
        raise HTTPException(422, "좌표가 올바르지 않습니다.")


# --- 날씨 ---

def weather(lat: float, lng: float, t_ms: int, now: datetime | None = None) -> dict[str, Any]:
    """그 시각(UTC 기준 그 시간 칸)의 날씨 코드와 기온"""
    now = now or datetime.now(timezone.utc)
    at = datetime.fromtimestamp(t_ms / 1000, timezone.utc)
    if at > now + timedelta(days=15):
        raise LookupError_("아직 날씨를 알 수 없는 날짜입니다.")
    if at.year < 1940:
        raise LookupError_("1940년 이전 날씨는 찾을 수 없습니다.")
    key = (round(lat, 2), round(lng, 2), at.strftime("%Y-%m-%dT%H"))
    hit = _weather_cache.get(key)
    if hit:
        return hit
    day = at.strftime("%Y-%m-%d")
    params = {
        "latitude": f"{lat:.4f}", "longitude": f"{lng:.4f}", "start_date": day, "end_date": day,
        "hourly": "temperature_2m,weather_code", "timezone": "GMT",
    }
    # 기록 보관소(ERA5)는 며칠 늦게 채워지므로 최근 날짜는 예보 쪽(지난 몇 달도 됨)에 묻는다
    bases = [FORECAST] if at > now - timedelta(days=7) else [ARCHIVE, FORECAST]
    last: Exception | None = None
    for base in bases:
        try:
            data = get_json(f"{base}?{urllib.parse.urlencode(params)}")
        except LookupError_ as e:
            last = e
            continue
        out = _pick_hour(data, at)
        if out:
            _weather_cache.put(key, out)
            return out
    if last:
        raise last
    raise LookupError_("그날 날씨 기록을 찾지 못했습니다.")


def _pick_hour(data: Any, at: datetime) -> dict[str, Any] | None:
    try:
        h = data["hourly"]
        times, temps, codes = h["time"], h["temperature_2m"], h["weather_code"]
    except (KeyError, TypeError):
        return None
    want = at.strftime("%Y-%m-%dT%H:00")
    # 그 시간 칸, 없으면 값이 있는 가장 가까운 칸
    order = sorted(range(len(times)), key=lambda i: (times[i] != want, abs(_hour_of(times[i]) - at.hour)))
    for i in order:
        if i < len(temps) and i < len(codes) and temps[i] is not None and codes[i] is not None:
            return {"code": int(codes[i]), "tempC": round(float(temps[i]), 1), "at": times[i] + "Z"}
    return None


def _hour_of(s: str) -> int:
    try:
        return int(s[11:13])
    except (ValueError, TypeError):
        return 0


# --- 장소 ---

_KO_CITY = re.compile(r"(특별자치시|특별자치도|특별시|광역시)$")


def short_name(addr: dict[str, Any], name: str | None = None) -> str:
    """'포항 장성동', '제주 애월읍', '도쿄 신주쿠' 처럼 짧게"""
    city = addr.get("city") or addr.get("town") or addr.get("county") or addr.get("municipality") or ""
    if not city:
        city = addr.get("state") or addr.get("province") or ""
    city = _KO_CITY.sub("", city)
    if re.fullmatch(r"[가-힣]{2,}시", city):
        city = city[:-1]
    area = addr.get("suburb") or addr.get("quarter") or addr.get("village") or addr.get("neighbourhood") or addr.get("hamlet") or addr.get("city_district") or addr.get("borough") or ""
    parts = [p for p in (city, area) if p]
    if name and name not in parts and len(name) <= 30:
        parts.append(name)
    out = " ".join(dict.fromkeys(parts))
    return out or addr.get("country") or ""


def place(lat: float, lng: float) -> dict[str, str]:
    key = (round(lat, 4), round(lng, 4))
    hit = _place_cache.get(key)
    if hit:
        return hit
    data = _nominatim("/reverse", {"format": "jsonv2", "lat": f"{lat:.6f}", "lon": f"{lng:.6f}", "zoom": 18, "addressdetails": 1, "accept-language": "ko"})
    if not isinstance(data, dict) or "error" in data:
        raise LookupError_("이 좌표의 장소 이름을 찾지 못했습니다.")
    addr = data.get("address") or {}
    # 가게·관광지 같은 이름이 있으면 붙인다 (길·건물 번호는 빼고)
    poi = data.get("name") if data.get("category") not in (None, "highway", "building", "place", "boundary", "landuse") else None
    out = {"name": short_name(addr, poi) or str(data.get("display_name", ""))[:60], "full": str(data.get("display_name", ""))}
    _place_cache.put(key, out)
    return out


def geocode(q: str) -> list[dict[str, Any]]:
    q = q.strip()
    hit = _geo_cache.get(q)
    if hit is not None:
        return hit
    data = _nominatim("/search", {"format": "jsonv2", "q": q, "limit": 6, "addressdetails": 1, "accept-language": "ko"})
    out = []
    for r in data if isinstance(data, list) else []:
        try:
            lat, lng = float(r["lat"]), float(r["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        poi = r.get("name") or None
        out.append({"name": short_name(r.get("address") or {}, poi) or poi or "", "full": str(r.get("display_name", "")), "lat": lat, "lng": lng})
    _geo_cache.put(q, out)
    return out


def _run(fn, *a):
    try:
        return fn(*a)
    except Busy as e:
        raise HTTPException(503, str(e), headers={"Retry-After": "2"}) from None
    except LookupError_ as e:
        raise HTTPException(502, str(e)) from None


# 1900년 ~ 2200년 (ms)
T_MIN, T_MAX = -2_208_988_800_000, 7_258_118_400_000


@router.get("/weather")
def weather_api(lat: float, lng: float, t: int, user: User = Depends(current_user)):
    check_coord(lat, lng)
    if not T_MIN <= t <= T_MAX:
        raise HTTPException(422, "날짜가 올바르지 않습니다.")
    limit.check(user.id)
    return _run(weather, lat, lng, t)


@router.get("/place")
def place_api(lat: float, lng: float, user: User = Depends(current_user)):
    check_coord(lat, lng)
    limit.check(user.id)
    return _run(place, lat, lng)


@router.get("/geocode")
def geocode_api(q: str, user: User = Depends(current_user)):
    if not q.strip() or len(q) > 200:
        raise HTTPException(422, "찾을 장소 이름을 넣어 주세요.")
    limit.check(user.id)
    return {"results": _run(geocode, q)}
