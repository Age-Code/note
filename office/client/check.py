#!/usr/bin/env python3
"""5분마다 돌릴 가벼운 확인. 할 일이 있을 때만 AI를 깨워 사용량을 아낀다.

끝낼 때 값: 0 = 할 일 있음(요약 JSON 출력), 1 = 없음, 2 = 오류
환경변수: OFFICE_URL (예: https://office-api.example.com), OFFICE_TOKEN (내 토큰)
"""
import json
import os
import sys
import urllib.error
import urllib.request


def summarize(inbox):
    if not inbox.get("has_work"):
        return None
    return {"rooms": inbox["rooms"]}


def main():
    url, token = os.environ.get("OFFICE_URL", "").rstrip("/"), os.environ.get("OFFICE_TOKEN", "")
    if not url or not token:
        print("OFFICE_URL 또는 OFFICE_TOKEN 이 없습니다", file=sys.stderr)
        return 2
    # User-Agent를 꼭 넣는다: 파이썬 기본값은 Cloudflare가 막을 수 있다(오류 1010)
    req = urllib.request.Request(url + "/api/inbox", headers={"Authorization": f"Bearer {token}", "User-Agent": "office-client/1.0"})
    try:
        with urllib.request.urlopen(req, timeout=20) as res:
            found = summarize(json.load(res))
    except urllib.error.HTTPError as e:
        print(f"HTTP {e.code}", file=sys.stderr)
        return 2
    except Exception as e:
        print(f"연결 오류: {type(e).__name__}", file=sys.stderr)
        return 2
    if found is None:
        return 1
    print(json.dumps(found, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
