"""의미 검색 · 관련 노트.

GET  /api/semantic/status              {mode: "embed" | "ngram"}
POST /api/semantic/search              {query, limit}  뜻(또는 표현)이 비슷한 내 노트
GET  /api/semantic/related/{guid}      이 노트와 비슷한 내 노트

두 가지 방식:
- embed: NOTE_EMBED_URL(OpenAI 호환 /embeddings)이 있으면 노트마다 벡터를 만들어 DB(note_vectors)에 두고 코사인 유사도로 찾는다.
  노트가 바뀐 것만 다시 만든다(digest). 라즈베리파이에서는 벡터 계산을 하지 않고 바깥 API에 맡긴다.
- ngram: 설정이 없으면 서버 안에서 글자 조각 TF-IDF로 비교한다. 한국어는 두 글자씩, 영어·숫자는 단어로 자른다.
  키도 바깥 연결도 필요 없고 가볍지만, 뜻보다는 표현이 겹치는 노트를 찾는다.
embed가 실패하면(연결·키 문제) 그 요청은 ngram으로 대신하고 warning을 붙인다.
"""
from __future__ import annotations

import hashlib
import logging
import math
import re
import sqlite3
import threading
from array import array
from collections import Counter, OrderedDict
from dataclasses import dataclass

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from . import ai, db
from .ai import _Doc, _user_notes
from .config import Settings
from .deps import RateLimiter, User, conn, current_user, settings
from .sync import check_guid

log = logging.getLogger("note.semantic")
router = APIRouter(prefix="/api/semantic")
limit = RateLimiter(120, 60)

MAX_TERMS = 300  # 노트 하나에 남기는 조각 수 (메모리)
TEXT_CHARS = 4000  # 노트에서 비교에 쓰는 앞부분 길이
EMBED_BATCH = 64
EMBED_PER_REQUEST = 512  # 한 요청에서 새로 만드는 벡터 수 (나머지는 다음 요청에)
CACHE_USERS = 4

_TOKEN_RE = re.compile(r"[가-힣぀-ヿ一-鿿]+|[a-z0-9]+")


def mode(s: Settings) -> str:
    return "embed" if s.embed_url else "ngram"


def tokens(text: str) -> list[str]:
    out: list[str] = []
    for m in _TOKEN_RE.finditer(text.lower()):
        w = m.group(0)
        if w[0].isascii():
            if len(w) >= 2:
                out.append(w)
        elif len(w) == 1:
            out.append(w)
        else:
            out.extend(w[i : i + 2] for i in range(len(w) - 1))
    return out


def _doc_text(d: _Doc) -> str:
    return f"{d.title}\n{d.title}\n{d.text[:TEXT_CHARS]}"


def _snippet(d: _Doc) -> str:
    return re.sub(r"\s+", " ", d.text).strip()[:140]


# ───────────────────────── n-gram TF-IDF ─────────────────────────


@dataclass
class _NgramIndex:
    stamp: tuple
    docs: list[_Doc]
    vecs: list[dict[str, float]]
    idf: dict[str, float]


def _weigh(tf: Counter, idf: dict[str, float], keep: int | None = MAX_TERMS) -> dict[str, float]:
    w = {t: (1 + math.log(n)) * idf.get(t, 0.0) for t, n in tf.items()}
    w = {t: v for t, v in w.items() if v > 0}
    if keep and len(w) > keep:
        w = dict(sorted(w.items(), key=lambda kv: kv[1], reverse=True)[:keep])
    norm = math.sqrt(sum(v * v for v in w.values())) or 1.0
    return {t: v / norm for t, v in w.items()}


def _cos(a: dict[str, float], b: dict[str, float]) -> float:
    if len(a) > len(b):
        a, b = b, a
    return sum(v * b.get(t, 0.0) for t, v in a.items())


_cache: OrderedDict[str, _NgramIndex] = OrderedDict()
_cache_lock = threading.Lock()


def _stamp(c: sqlite3.Connection, user_id: str) -> tuple:
    r = c.execute("select max(usn), count(*) from sync_entities where user_id = ? and kind = 'note'", (user_id,)).fetchone()
    t = c.execute("select max(updated), count(*) from ai_texts where user_id = ?", (user_id,)).fetchone()
    return (r[0], r[1], t[0], t[1])


def ngram_index(c: sqlite3.Connection, user_id: str) -> _NgramIndex:
    st = _stamp(c, user_id)
    with _cache_lock:
        hit = _cache.get(user_id)
        if hit and hit.stamp == st:
            _cache.move_to_end(user_id)
            return hit
    docs = _user_notes(c, user_id)
    tfs = [Counter(tokens(_doc_text(d))) for d in docs]
    df: Counter = Counter()
    for tf in tfs:
        df.update(tf.keys())
    n = len(docs)
    idf = {t: math.log((n + 1) / (k + 0.5)) for t, k in df.items()}
    idx = _NgramIndex(st, docs, [_weigh(tf, idf) for tf in tfs], idf)
    with _cache_lock:
        _cache[user_id] = idx
        _cache.move_to_end(user_id)
        while len(_cache) > CACHE_USERS:
            _cache.popitem(last=False)
    return idx


def _rank(scored: list[tuple[float, _Doc]], n: int, floor: float) -> list[dict]:
    scored = [x for x in scored if x[0] >= floor]
    scored.sort(key=lambda x: (x[0], x[1].updated), reverse=True)
    if scored:
        # 가장 비슷한 것보다 한참 낮은 것은 버린다 (억지 결과 줄이기)
        top = scored[0][0]
        scored = [x for x in scored if x[0] >= top * 0.45]
    return [{"guid": d.guid, "title": d.title, "score": round(sc, 3), "snippet": _snippet(d)} for sc, d in scored[:n]]


def ngram_search(c: sqlite3.Connection, user_id: str, query: str, n: int) -> list[dict]:
    idx = ngram_index(c, user_id)
    q = _weigh(Counter(tokens(query)), idx.idf, keep=None)
    if not q:
        return []
    return _rank([(_cos(q, v), d) for v, d in zip(idx.vecs, idx.docs)], n, 0.08)


def ngram_related(c: sqlite3.Connection, user_id: str, guid: str, n: int) -> list[dict]:
    idx = ngram_index(c, user_id)
    me = next((i for i, d in enumerate(idx.docs) if d.guid == guid), None)
    if me is None:
        return []
    v = idx.vecs[me]
    return _rank([(_cos(v, w), d) for i, (w, d) in enumerate(zip(idx.vecs, idx.docs)) if i != me], n, 0.06)


# ───────────────────────── 임베딩 ─────────────────────────


class EmbedError(Exception):
    pass


def _embed_user(s: Settings, texts: list[str]) -> list[list[float]]:
    """사용자가 넣은 키·주소로 임베딩 (내부 주소 검사, 넘겨주기 안 따라감)"""
    import json

    from . import outbound

    headers = {"Content-Type": "application/json"}
    if s.embed_key:
        headers["Authorization"] = f"Bearer {s.embed_key}"
    try:
        st, raw = outbound.request("POST", s.embed_url, "/embeddings", headers=headers, body=json.dumps({"model": s.embed_model, "input": texts}).encode(), timeout=60.0, allowlist=s.ai_url_allowlist)
    except (outbound.Blocked, outbound.NetError) as e:
        raise EmbedError(str(e))
    if st >= 300:
        log.warning("임베딩 실패 %s: %s", st, ai.redact(raw[:300].decode("utf-8", "replace")))
        raise EmbedError(f"임베딩 서버가 오류를 돌려주었습니다 ({st}).")
    try:
        body = json.loads(raw)
        u = body.get("usage") or {}
        ai.add_usage(u.get("prompt_tokens") or u.get("total_tokens"), 0)
        data = sorted(body["data"], key=lambda x: x.get("index", 0))
        return [list(map(float, x["embedding"])) for x in data]
    except (ValueError, KeyError, TypeError, AttributeError):
        raise EmbedError("임베딩 서버의 답을 읽지 못했습니다.")


def embed_texts(s: Settings, texts: list[str]) -> list[list[float]]:
    """OpenAI 호환 /embeddings. 테스트에서 바꿔 끼운다."""
    if s.ai_user_net:
        return _embed_user(s, texts)
    import httpx2  # anthropic이 함께 설치하는 HTTP 라이브러리

    headers = {"authorization": f"Bearer {s.embed_key}"} if s.embed_key else {}
    try:
        r = httpx2.post(f"{s.embed_url}/embeddings", headers=headers, json={"model": s.embed_model, "input": texts}, timeout=60.0)
    except httpx2.HTTPError as e:
        raise EmbedError(f"임베딩 서버(NOTE_EMBED_URL)에 연결하지 못했습니다: {e.__class__.__name__}")
    if r.status_code >= 400:
        log.warning("임베딩 실패 %s: %s", r.status_code, ai.redact(r.text[:300]))
        raise EmbedError(f"임베딩 서버가 오류를 돌려주었습니다 ({r.status_code}).")
    try:
        data = sorted(r.json()["data"], key=lambda x: x.get("index", 0))
        return [list(map(float, x["embedding"])) for x in data]
    except (ValueError, KeyError, TypeError):
        raise EmbedError("임베딩 서버의 답을 읽지 못했습니다.")


def _norm(v: list[float]) -> array:
    n = math.sqrt(sum(x * x for x in v)) or 1.0
    return array("f", (x / n for x in v))


def _dot(a: array, b: array) -> float:
    return sum(x * y for x, y in zip(a, b))


def _digest(s: Settings, d: _Doc) -> str:
    return hashlib.sha1(f"{s.embed_model}\n{d.title}\n{d.text[:TEXT_CHARS]}".encode()).hexdigest()


_vec_cache: OrderedDict[str, dict[str, tuple[str, array]]] = OrderedDict()


def embed_index(c: sqlite3.Connection, s: Settings, user_id: str) -> tuple[list[_Doc], dict[str, array]]:
    """바뀐 노트만 새로 벡터를 만들고, (노트, guid → 벡터)를 돌려준다. 아직 못 만든 노트는 벡터 없이 빠진다."""
    with db.read(c):
        docs = _user_notes(c, user_id)
        rows = {r["guid"]: (r["digest"], r["vec"]) for r in c.execute("select guid, digest, vec from note_vectors where user_id = ? and model = ?", (user_id, s.embed_model))}
    with _cache_lock:
        mem = _vec_cache.get(user_id, {})
    have: dict[str, tuple[str, array]] = {}
    for g, (dg, blob) in rows.items():
        m = mem.get(g)
        have[g] = m if m and m[0] == dg else (dg, array("f", blob))
    todo = [d for d in docs if g_digest_mismatch(have, d, s)][:EMBED_PER_REQUEST]
    fresh: list[tuple[_Doc, str, array]] = []
    for i in range(0, len(todo), EMBED_BATCH):
        batch = todo[i : i + EMBED_BATCH]
        vecs = embed_texts(s, [f"{d.title}\n{d.text[:TEXT_CHARS]}" for d in batch])
        if len(vecs) != len(batch):
            raise EmbedError("임베딩 서버가 보낸 벡터 수가 맞지 않습니다.")
        fresh += [(d, _digest(s, d), _norm(v)) for d, v in zip(batch, vecs)]
    live = {d.guid for d in docs}
    gone = [g for g in rows if g not in live]
    if fresh or gone:
        with db.write(c):
            c.executemany(
                "insert into note_vectors (user_id, guid, model, digest, vec) values (?, ?, ?, ?, ?) "
                "on conflict (user_id, guid) do update set model = excluded.model, digest = excluded.digest, vec = excluded.vec",
                [(user_id, d.guid, s.embed_model, dg, v.tobytes()) for d, dg, v in fresh],
            )
            c.executemany("delete from note_vectors where user_id = ? and guid = ?", [(user_id, g) for g in gone])
    for d, dg, v in fresh:
        have[d.guid] = (dg, v)
    for g in gone:
        have.pop(g, None)
    with _cache_lock:
        _vec_cache[user_id] = have
        _vec_cache.move_to_end(user_id)
        while len(_vec_cache) > CACHE_USERS:
            _vec_cache.popitem(last=False)
    return docs, {g: v for g, (_, v) in have.items()}


def g_digest_mismatch(have: dict[str, tuple[str, array]], d: _Doc, s: Settings) -> bool:
    h = have.get(d.guid)
    return h is None or h[0] != _digest(s, d)


def embed_search(c: sqlite3.Connection, s: Settings, user_id: str, query: str, n: int) -> list[dict]:
    docs, vecs = embed_index(c, s, user_id)
    q = _norm(embed_texts(s, [query])[0])
    return _rank([(_dot(q, vecs[d.guid]), d) for d in docs if d.guid in vecs], n, 0.2)


def embed_related(c: sqlite3.Connection, s: Settings, user_id: str, guid: str, n: int) -> list[dict]:
    docs, vecs = embed_index(c, s, user_id)
    me = vecs.get(guid)
    if me is None:
        return []
    return _rank([(_dot(me, vecs[d.guid]), d) for d in docs if d.guid != guid and d.guid in vecs], n, 0.3)


# ───────────────────────── API ─────────────────────────


def embed_settings(c: sqlite3.Connection, s: Settings, user_id: str) -> tuple[Settings | None, "ai.AiCfg"]:
    """이 계정이 쓸 임베딩 설정(자기 키 또는 서버 NOTE_EMBED_URL). 없거나 AI를 멈춰 뒀으면 None"""
    cfg = ai.resolve(c, s, user_id)
    if cfg.embed is None or cfg.paused:
        return None, cfg
    return cfg.embed, cfg


@router.get("/status")
def status(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    es, _ = embed_settings(c, s, user.id)
    return {"mode": "embed" if es else "ngram"}


class SearchIn(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    limit: int = Field(10, ge=1, le=30)


def _run(c: sqlite3.Connection, s: Settings, user_id: str, embed, ngram) -> dict:
    """embed(es)는 임베딩 설정을 받아 결과를 낸다. 자기 키면 요청 수·토큰을 그 계정 한도에 센다."""
    es, cfg = embed_settings(c, s, user_id)
    if es is None:
        return {"mode": "ngram", "results": ngram()}
    run = None
    if es.ai_user_net:
        try:
            run = ai.spend(c, s, user_id, ai.replace_cfg(cfg, source="user", model=es.embed_model), "embed")
        except HTTPException as e:
            return {"mode": "ngram", "results": ngram(), "warning": str(e.detail)}
        ai.take_usage()
    try:
        out = {"mode": "embed", "results": embed(es)}
        if run:
            run.record(True)
        return out
    except EmbedError as e:
        if run:
            run.record(False)
        log.warning("의미 검색: 임베딩 대신 n-gram 사용 (%s)", e)
        return {"mode": "ngram", "results": ngram(), "warning": str(e)}


def search_notes(c: sqlite3.Connection, s: Settings, user_id: str, query: str, n: int) -> list[dict]:
    """AI 비서 등이 쓰는 검색: 임베딩이 되면 그것, 아니면 n-gram"""

    def ngram():
        with db.read(c):
            return ngram_search(c, user_id, query, n)

    return _run(c, s, user_id, lambda es: embed_search(c, es, user_id, query, n), ngram)["results"]


@router.post("/search")
def search(body: SearchIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    q = body.query.strip()
    if not q:
        raise HTTPException(422, "무엇을 찾을지 적어 주세요.")
    limit.check(user.id)

    def ngram():
        with db.read(c):
            return ngram_search(c, user.id, q, body.limit)

    return _run(c, s, user.id, lambda es: embed_search(c, es, user.id, q, body.limit), ngram)


@router.get("/related/{guid}")
def related(guid: str, n: int = 5, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    guid = check_guid(guid)
    n = max(1, min(n, 20))
    limit.check(user.id)

    def ngram():
        with db.read(c):
            return ngram_related(c, user.id, guid, n)

    return _run(c, s, user.id, lambda es: embed_related(c, es, user.id, guid, n), ngram)
