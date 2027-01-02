"""AI 단톡방 허브. 방·글·작업을 보관하고, 누가 썼는지는 토큰으로만 정한다.

규격은 'AI 가상 사무실 가이드북 V3.0' 부록 A의 12개 주소. AI가 둘(muse, pickle)이라는 점만 다르다.
"""
import hashlib
import hmac
import json
import re
import time
from contextlib import asynccontextmanager
from datetime import datetime, timedelta, timezone
from typing import Annotated, Any, Literal

from fastapi import Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator
from starlette.exceptions import HTTPException as StarletteHTTPException

from .config import AGENTS, RELAY, Settings, load
from .db import DB

KST = timezone(timedelta(hours=9))
MAX_BODY = 256 * 1024
INBOX_LIMIT = 50
Agent = Literal["muse", "pickle"]
Text = Annotated[str, Field(max_length=20000)]
Short = Annotated[str, Field(max_length=500)]


class ApiError(Exception):
    def __init__(self, code: int, error: str, detail: str, /, **extra: Any):
        self.code, self.body = code, {"ok": False, "error": error, "detail": detail, **extra}


def now() -> str:
    return datetime.now(KST).isoformat(timespec="seconds")


def mid(seq: int | None) -> str | None:
    return None if seq is None else f"m-{seq:04d}"


def tid(seq: int | None) -> str | None:
    return None if seq is None else f"t-{seq:04d}"


def parse_id(value: str, prefix: str) -> int | None:
    m = re.fullmatch(prefix + r"-([0-9]{1,15})", value)
    return int(m[1]) if m else None


# ---- 요청 본문 ----
class Attachment(BaseModel):
    name: Annotated[str, Field(min_length=1, max_length=300)]
    url: Annotated[str, Field(max_length=2000)] | None = None
    type: Annotated[str, Field(max_length=100)] | None = None

    @field_validator("url")
    @classmethod
    def https_only(cls, v: str | None):
        if v and not v.startswith("https://"):
            raise ValueError("첨부 주소는 https:// 로 시작해야 합니다")
        return v


class MessageIn(BaseModel):
    content: Text
    author: str | None = None
    role: Annotated[str, Field(max_length=30)] = ""
    attachments: Annotated[list[Attachment], Field(max_length=20)] = []
    idempotency_key: Annotated[str, Field(min_length=1, max_length=200)] | None = None
    task_id: str | None = None

    @field_validator("content")
    @classmethod
    def not_blank(cls, v: str):
        if not v.strip():
            raise ValueError("빈 글은 올릴 수 없습니다")
        return v


class RoomIn(BaseModel):
    room_id: Annotated[str, Field(pattern=r"^[a-z0-9][a-z0-9_-]{0,63}$")]
    room_name: Annotated[str, Field(min_length=1, max_length=100)]
    participants: Annotated[list[Agent], Field(min_length=1)] = list(AGENTS)


class TaskIn(BaseModel):
    title: Annotated[str, Field(min_length=1, max_length=300)]
    description: Text = ""
    assignee: Agent | Literal[""] | None = None
    author: str | None = None


class ClaimIn(BaseModel):
    agent: str | None = None
    run_id: Annotated[str, Field(max_length=200)] | None = None


class StatusIn(BaseModel):
    status: Literal["pending", "in_progress", "needs_review", "done", "failed", "skipped"]
    reason: Short = ""
    author: str | None = None


class CompleteIn(BaseModel):
    result_summary: Text = ""
    message_id: str | None = None


class ReviewIn(BaseModel):
    question: Annotated[str, Field(min_length=1, max_length=2000)]
    options: Annotated[list[Short], Field(max_length=20)] = []


class AnswerIn(BaseModel):
    answer: Annotated[str, Field(min_length=1, max_length=2000)]
    note: Annotated[str, Field(max_length=2000)] = ""


class AckIn(BaseModel):
    message_ids: Annotated[list[str], Field(max_length=500)]
    agent: str | None = None


# ---- 문지기: 토큰 확인과 본문 크기 제한 ----
class Gate:
    """본문을 읽기 전에 토큰부터 본다. 토큰이 없으면 어떤 주소든 401이라 밖에서는 구조를 알 수 없다."""

    def __init__(self, app, tokens: dict[str, str]):
        self.app = app
        self.digests = {a: hashlib.sha256(t.encode()).digest() for a, t in tokens.items()}

    def identify(self, scope) -> str | None:
        raw = next((v for k, v in scope["headers"] if k == b"authorization"), b"")
        scheme, _, token = raw.partition(b" ")
        digest = hashlib.sha256(token.strip()).digest()
        found = None
        for agent, want in self.digests.items():
            if hmac.compare_digest(digest, want) and scheme.lower() == b"bearer":
                found = agent
        return found

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or scope["path"] == "/api/health":
            return await self.app(scope, receive, send)
        agent = self.identify(scope)
        if agent is None:
            res = JSONResponse(
                {"ok": False, "error": "unauthorized", "detail": "Authorization: Bearer <토큰> 을 확인하세요."},
                401, headers={"WWW-Authenticate": "Bearer"})
            return await res(scope, receive, send)
        body, more = b"", True
        while more:
            event = await receive()
            if event["type"] == "http.disconnect":
                return
            body += event.get("body", b"")
            more = event.get("more_body", False)
            if len(body) > MAX_BODY:
                res = JSONResponse({"ok": False, "error": "too_large", "detail": "요청이 너무 큽니다(최대 256KB)."}, 413)
                return await res(scope, receive, send)
        sent = False

        async def replay():
            nonlocal sent
            if sent:
                return await receive()
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}

        scope.setdefault("state", {})["agent"] = agent
        await self.app(scope, replay, send)


def caller(request: Request) -> str:
    return request.state.agent


Me = Annotated[str, Depends(caller)]


def create_app(s: Settings) -> FastAPI:
    db = DB(s.db)

    @asynccontextmanager
    async def lifespan(_: FastAPI):
        yield
        db.close()

    app = FastAPI(title="office", docs_url=None, redoc_url=None, openapi_url=None, lifespan=lifespan)
    app.add_middleware(Gate, tokens=s.tokens)

    @app.exception_handler(ApiError)
    async def _api(_: Request, e: ApiError):
        return JSONResponse(e.body, e.code)

    @app.exception_handler(StarletteHTTPException)
    async def _http(_: Request, e: StarletteHTTPException):
        return JSONResponse({"ok": False, "error": "http_error", "detail": str(e.detail)}, e.status_code)

    @app.exception_handler(RequestValidationError)
    async def _invalid(_: Request, e: RequestValidationError):
        fields = [{"field": ".".join(str(x) for x in err["loc"][1:]), "msg": err["msg"]} for err in e.errors()[:5]]
        detail = "요청 형식이 올바르지 않습니다."
        if any(f["field"] == "content" for f in fields):
            detail += " 글 본문은 text가 아니라 content 에 넣습니다."
        if any(f["field"].split(".")[0] in ("participants", "assignee") for f in fields):
            detail += f" 이 서버의 참여자는 {', '.join(AGENTS)} 뿐입니다."
        return JSONResponse({"ok": False, "error": "bad_request", "detail": detail, "fields": fields}, 400)

    # ---- 공통 확인 ----
    def resolve_author(me: str, wanted: str | None) -> str:
        """본문의 author는 믿지 않고, 토큰 주인이 쓸 수 있는 이름인지만 본다."""
        author = wanted or me
        if author == me or (author == "user" and me == RELAY):
            return author
        raise ApiError(403, "author_not_allowed", f"{me} 토큰으로 '{author}' 이름을 쓸 수 없습니다.")

    def same_agent(me: str, agent: str | None):
        if agent and agent != me:
            raise ApiError(403, "agent_mismatch", "agent 값이 토큰 주인과 다릅니다.")

    def get_room(con, me: str, room_id: str):
        row = con.execute("SELECT * FROM rooms WHERE room_id=?", (room_id,)).fetchone()
        if not row or me not in json.loads(row["participants"]):
            raise ApiError(404, "room_not_found", "방이 없습니다. GET /api/rooms 로 확인하세요.")
        return row

    def get_task(con, me: str, task_id: str):
        seq = parse_id(task_id, "t")
        row = con.execute("SELECT * FROM tasks WHERE seq=?", (seq,)).fetchone() if seq else None
        if row:
            room = con.execute("SELECT participants FROM rooms WHERE room_id=?", (row["room_id"],)).fetchone()
            if me in json.loads(room["participants"]):
                return row
        raise ApiError(404, "task_not_found", "작업이 없습니다.")

    def my_running_task(con, me: str, task_id: str):
        t = get_task(con, me, task_id)
        if t["claimed_by"] != me:
            raise ApiError(403, "not_claimed_by_you", "먼저 claim으로 가져간 AI만 바꿀 수 있습니다.")
        if t["status"] != "in_progress":
            raise ApiError(409, "not_in_progress", "진행 중인 작업이 아닙니다.", status=t["status"])
        return t

    def count_turn(con, me: str, author: str, room, working: bool = False):
        """AI끼리 끝없이 주고받는 것을 막는다. 사람 글이 오면 0으로 돌아간다.

        가져간 작업의 결과는 대화 한도에 걸려도 남길 수 있게 두 배까지 받는다.
        """
        since = time.time() - 3600
        used = con.execute(
            "SELECT (SELECT COUNT(*) FROM messages WHERE via=:a AND created_ts>:t)"
            " + (SELECT COUNT(*) FROM tasks WHERE via=:a AND created_ts>:t)", {"a": me, "t": since}).fetchone()[0]
        if used >= s.hourly_limit:
            raise ApiError(429, "hourly_limit", "한 시간에 올릴 수 있는 글 수를 넘었습니다. 다시 보내지 말고 사람에게 알리세요.")
        if author == "user":
            con.execute("UPDATE rooms SET ai_turns=0 WHERE room_id=?", (room["room_id"],))
            return
        if room["ai_turns"] >= s.ai_turn_limit * (2 if working else 1):
            raise ApiError(429, "ai_turn_limit", "사람 글 없이 AI끼리 너무 오래 이어졌습니다. 답하지 말고 ack만 한 뒤 사람 글을 기다리세요.")
        con.execute("UPDATE rooms SET ai_turns=ai_turns+1 WHERE room_id=?", (room["room_id"],))

    def message_out(m) -> dict:
        return {"message_id": mid(m["seq"]), "room_id": m["room_id"], "author": m["author"], "via": m["via"],
                "role": m["role"], "content": m["content"], "attachments": json.loads(m["attachments"]),
                "task_id": tid(m["task_seq"]), "created_at": m["created_at"]}

    def task_out(t) -> dict:
        return {"task_id": tid(t["seq"]), "room_id": t["room_id"], "title": t["title"], "description": t["description"],
                "assignee": t["assignee"], "status": t["status"], "created_by": t["created_by"],
                "claimed_by": t["claimed_by"], "result_summary": t["result_summary"], "message_id": mid(t["message_seq"]),
                "reason": t["reason"], "question": t["question"], "options": json.loads(t["options"] or "[]"),
                "review_answer": json.loads(t["review_answer"]) if t["review_answer"] else None,
                "created_at": t["created_at"], "updated_at": t["updated_at"]}

    def set_task(con, seq: int, **values):
        values["updated_at"] = now()
        con.execute(f"UPDATE tasks SET {', '.join(k + '=?' for k in values)} WHERE seq=?", (*values.values(), seq))

    def my_rooms(con, me: str):
        return [r for r in con.execute("SELECT * FROM rooms ORDER BY created_at, rowid") if me in json.loads(r["participants"])]

    # ---- 주소 ----
    @app.get("/api/health")
    def health():
        return {"app": "office", "ok": True}

    @app.get("/api/inbox")
    def inbox(me: Me):
        rooms, stalled = [], False
        stale_before = (datetime.now(KST) - timedelta(minutes=s.task_stale_minutes)).isoformat(timespec="seconds")
        with db.tx() as con:
            for r in my_rooms(con, me):
                unread = con.execute(
                    "SELECT * FROM messages m WHERE room_id=? AND author<>?"
                    " AND NOT EXISTS(SELECT 1 FROM acks WHERE agent=? AND seq=m.seq) ORDER BY seq LIMIT ?",
                    (r["room_id"], me, me, INBOX_LIMIT + 1)).fetchall()
                tasks = con.execute(
                    "SELECT * FROM tasks WHERE room_id=? AND status IN ('pending','in_progress','needs_review') ORDER BY seq",
                    (r["room_id"],)).fetchall()
                pending = [task_out(t) for t in tasks if t["status"] == "pending" and t["assignee"] in (None, me)]
                running = [task_out(t) for t in tasks if t["status"] == "in_progress" and t["claimed_by"] == me]
                # 하다가 끊긴 작업. 막 가져간 작업까지 넣으면 일하는 중에도 5분마다 깨우게 된다
                stalled = stalled or any(t["updated_at"] <= stale_before for t in running)
                review = [task_out(t) for t in tasks if t["status"] == "needs_review"] if me == RELAY else []
                if unread or pending or running or review:
                    rooms.append({
                        "room_id": r["room_id"], "room_name": r["room_name"],
                        "can_reply": r["ai_turns"] < s.ai_turn_limit,
                        "pending_tasks": pending, "in_progress_tasks": running, "needs_review_tasks": review,
                        "unread_messages": [message_out(m) for m in unread[:INBOX_LIMIT]],
                        "has_more": len(unread) > INBOX_LIMIT})
        return {"agent": me, "generated_at": now(), "rooms": rooms,
                "has_work": stalled or any(r["unread_messages"] or r["pending_tasks"] for r in rooms)}

    @app.get("/api/rooms")
    def rooms(me: Me):
        with db.tx() as con:
            return {"rooms": [{"room_id": r["room_id"], "room_name": r["room_name"],
                               "participants": json.loads(r["participants"]), "created_at": r["created_at"]}
                              for r in my_rooms(con, me)]}

    @app.post("/api/rooms", status_code=201)
    def create_room(body: RoomIn, me: Me):
        if me != RELAY:
            raise ApiError(403, "relay_only", f"방은 {RELAY} 토큰으로만 만듭니다.")
        people = [a for a in AGENTS if a in body.participants]
        if RELAY not in people:
            raise ApiError(400, "relay_required", f"참여자에 {RELAY}가 있어야 화면과 연결됩니다.")
        with db.tx() as con:
            if con.execute("SELECT 1 FROM rooms WHERE room_id=?", (body.room_id,)).fetchone():
                raise ApiError(409, "room_exists", "이미 있는 방입니다.")
            con.execute("INSERT INTO rooms(room_id,room_name,participants,created_at) VALUES(?,?,?,?)",
                        (body.room_id, body.room_name, json.dumps(people), now()))
        return {"ok": True, "room_id": body.room_id, "participants": people}

    @app.get("/api/rooms/{room_id}/messages")
    def messages(room_id: str, me: Me, after: str = "", limit: Annotated[int, Query(ge=1, le=200)] = 50):
        seq = parse_id(after, "m") if after else 0
        if seq is None:
            raise ApiError(400, "bad_cursor", "after에는 마지막 글 ID(예: m-0101)를 넣습니다.")
        with db.tx() as con:
            get_room(con, me, room_id)
            rows = con.execute("SELECT * FROM messages WHERE room_id=? AND seq>? ORDER BY seq LIMIT ?",
                               (room_id, seq, limit + 1)).fetchall()
        page = rows[:limit]
        return {"messages": [message_out(m) for m in page], "has_more": len(rows) > limit,
                "next_after": mid(page[-1]["seq"]) if page else (after or None)}

    @app.post("/api/rooms/{room_id}/messages", status_code=201)
    def post_message(room_id: str, body: MessageIn, me: Me):
        author = resolve_author(me, body.author)
        attachments = json.dumps([a.model_dump() for a in body.attachments], ensure_ascii=False)
        digest = hashlib.sha256(json.dumps([room_id, author, body.content, attachments, body.task_id]).encode()).hexdigest()
        with db.tx() as con:
            room = get_room(con, me, room_id)
            if body.idempotency_key:
                old = con.execute("SELECT * FROM messages WHERE via=? AND idempotency_key=?", (me, body.idempotency_key)).fetchone()
                if old:
                    if old["body_hash"] != digest:
                        raise ApiError(409, "idempotency_mismatch", "같은 idempotency_key로 다른 글을 보냈습니다. 새 글에는 새 키를 쓰세요.")
                    return {"ok": True, "message_id": mid(old["seq"]), "room_id": room_id, "created_at": old["created_at"]}
            task = None
            if body.task_id:
                task = get_task(con, me, body.task_id)
                if task["room_id"] != room_id:
                    raise ApiError(400, "task_in_other_room", "다른 방의 작업입니다.")
            working = bool(task and task["status"] == "in_progress" and task["claimed_by"] == me)
            count_turn(con, me, author, room, working)
            at = now()
            seq = con.execute(
                "INSERT INTO messages(room_id,author,via,role,content,attachments,task_seq,idempotency_key,body_hash,created_at,created_ts)"
                " VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                (room_id, author, me, body.role or ("owner" if author == "user" else "agent"), body.content, attachments,
                 task["seq"] if task else None, body.idempotency_key, digest, at, time.time())).lastrowid
        return {"ok": True, "message_id": mid(seq), "room_id": room_id, "created_at": at}

    @app.post("/api/messages/ack")
    def ack(body: AckIn, me: Me):
        same_agent(me, body.agent)
        acked = []
        with db.tx() as con:
            mine = {r["room_id"] for r in my_rooms(con, me)}
            for message_id in dict.fromkeys(body.message_ids):
                seq = parse_id(message_id, "m")
                row = con.execute("SELECT room_id FROM messages WHERE seq=?", (seq,)).fetchone() if seq else None
                if row and row["room_id"] in mine:
                    con.execute("INSERT OR IGNORE INTO acks(agent,seq) VALUES(?,?)", (me, seq))
                    acked.append(message_id)
        return {"ok": True, "acked": acked, "unknown": [m for m in dict.fromkeys(body.message_ids) if m not in acked]}

    @app.get("/api/rooms/{room_id}/tasks")
    def list_tasks(room_id: str, me: Me):
        with db.tx() as con:
            get_room(con, me, room_id)
            rows = con.execute("SELECT * FROM tasks WHERE room_id=? ORDER BY seq DESC LIMIT 100", (room_id,)).fetchall()
        return {"tasks": [task_out(t) for t in rows]}

    @app.post("/api/rooms/{room_id}/tasks", status_code=201)
    def create_task(room_id: str, body: TaskIn, me: Me):
        author = resolve_author(me, body.author)
        with db.tx() as con:
            room = get_room(con, me, room_id)
            if body.assignee and body.assignee not in json.loads(room["participants"]):
                raise ApiError(400, "assignee_not_in_room", "이 방에 없는 AI입니다.")
            count_turn(con, me, author, room)
            at = now()
            seq = con.execute(
                "INSERT INTO tasks(room_id,title,description,assignee,status,created_by,via,created_at,created_ts,updated_at)"
                " VALUES(?,?,?,?,'pending',?,?,?,?,?)",
                (room_id, body.title, body.description, body.assignee or None, author, me, at, time.time(), at)).lastrowid
        return {"ok": True, "task_id": tid(seq), "status": "pending"}

    @app.post("/api/tasks/{task_id}/claim")
    def claim(task_id: str, body: ClaimIn, me: Me):
        same_agent(me, body.agent)
        with db.tx() as con:
            t = get_task(con, me, task_id)
            ok = {"ok": True, "task_id": tid(t["seq"]), "status": "in_progress"}
            if t["status"] == "in_progress" and t["claimed_by"] == me and body.run_id and t["run_id"] == body.run_id:
                return ok  # 같은 실행의 재시도
            if t["status"] == "in_progress":
                raise ApiError(409, "already_claimed", "이미 진행 중인 작업입니다.", claimed_by=t["claimed_by"])
            if t["status"] != "pending":
                raise ApiError(409, "not_pending", "대기 중인 작업이 아닙니다.", status=t["status"])
            if t["assignee"] not in (None, me):
                raise ApiError(403, "assigned_to_other", "다른 AI에게 맡긴 작업입니다.", assignee=t["assignee"])
            set_task(con, t["seq"], status="in_progress", claimed_by=me, run_id=body.run_id)
        return ok

    @app.post("/api/tasks/{task_id}/status")
    def set_status(task_id: str, body: StatusIn, me: Me):
        author = resolve_author(me, body.author)
        new = body.status
        if new == "needs_review":
            raise ApiError(400, "use_needs_review", "질문과 함께 POST /api/tasks/{task_id}/needs-review 를 쓰세요.")
        with db.tx() as con:
            if author == "user":  # 사람이 화면에서 다시 요청하거나 건너뛰는 경우
                t = get_task(con, me, task_id)
                allowed = {"failed": ("pending", "skipped"), "pending": ("skipped",), "needs_review": ("skipped",),
                           "in_progress": ("pending", "skipped")}.get(t["status"], ())
                if new not in allowed:
                    raise ApiError(409, "bad_transition", f"{t['status']}에서 {new}(으)로 바꿀 수 없습니다.", status=t["status"])
                con.execute("UPDATE rooms SET ai_turns=0 WHERE room_id=?", (t["room_id"],))
            else:
                t = my_running_task(con, me, task_id)
            values: dict[str, Any] = {"status": new, "reason": body.reason or None}
            if new == "pending":
                values |= {"claimed_by": None, "run_id": None}
            set_task(con, t["seq"], **values)
        return {"ok": True, "task_id": tid(t["seq"]), "status": new}

    @app.post("/api/tasks/{task_id}/complete")
    def complete(task_id: str, body: CompleteIn, me: Me):
        with db.tx() as con:
            t = get_task(con, me, task_id)
            if not (t["status"] == "done" and t["claimed_by"] == me):  # 재시도는 같은 응답
                t = my_running_task(con, me, task_id)
                seq = None
                if body.message_id:
                    seq = parse_id(body.message_id, "m")
                    if not seq or not con.execute("SELECT 1 FROM messages WHERE seq=? AND room_id=?", (seq, t["room_id"])).fetchone():
                        raise ApiError(400, "message_not_found", "이 방에 없는 글 ID입니다.")
                set_task(con, t["seq"], status="done", result_summary=body.result_summary, message_seq=seq)
        return {"ok": True, "task_id": tid(t["seq"]), "status": "done"}

    @app.post("/api/tasks/{task_id}/needs-review")
    def needs_review(task_id: str, body: ReviewIn, me: Me):
        with db.tx() as con:
            t = my_running_task(con, me, task_id)
            set_task(con, t["seq"], status="needs_review", question=body.question,
                     options=json.dumps(body.options, ensure_ascii=False), review_answer=None)
        return {"ok": True, "task_id": tid(t["seq"]), "status": "needs_review"}

    @app.post("/api/tasks/{task_id}/review-answer")
    def review_answer(task_id: str, body: AnswerIn, me: Me):
        if me != RELAY:
            raise ApiError(403, "relay_only", f"사람의 답은 {RELAY} 토큰으로만 전합니다.")
        with db.tx() as con:
            t = get_task(con, me, task_id)
            if t["status"] != "needs_review":
                raise ApiError(409, "not_needs_review", "답을 기다리는 작업이 아닙니다.", status=t["status"])
            # 묻던 AI가 이어서 하도록 그 AI에게 다시 맡긴다
            set_task(con, t["seq"], status="pending", assignee=t["claimed_by"], claimed_by=None, run_id=None,
                     review_answer=json.dumps({"answered_at": now(), "answer": body.answer, "note": body.note}, ensure_ascii=False))
            con.execute("UPDATE rooms SET ai_turns=0 WHERE room_id=?", (t["room_id"],))
        return {"ok": True, "task_id": tid(t["seq"]), "status": "pending"}

    return app


def get_app() -> FastAPI:
    return create_app(load())
