"""노트 공유 API (구현 명세 ③ §6)

사람 초대: 이메일 + 권한 read(보기) / modify(편집) / full(편집 + 다른 사람 초대)
링크 공유: 링크 있는 누구나 view(보기) / edit(편집). 로그인 없이 열린다.

공유된 노트는 소유자의 sync_entities 행 하나뿐이다. 받은 사람이 고치면 소유자의 USN이 올라가
소유자의 기기들은 평소 동기화로 바뀐 내용을 받는다. 동시에 고치면 USN 비교로 늦게 온 쪽이 서버본을 돌려받는다.
받은 사람은 제목·본문(과 거기서 계산한 값)만 바꿀 수 있다.
"""
from __future__ import annotations

import json
import re
import secrets
import sqlite3
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel

from . import db, history
from .config import Settings
from .deps import RateLimiter, User, client_ip, conn, current_user, lenient_user, settings
from .security import now_ms
from .sync import MAX_ENTITY_BYTES, bump_usn, check_guid

router = APIRouter(prefix="/api")

EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
PERSON = ("read", "modify", "full")
RANK = {"read": 1, "modify": 2, "full": 3}
LINK = ("view", "edit")
PATCH_KEYS = ("title", "content", "contentText", "contentHash", "contentLength", "hasTodo", "hasCheckedTodo", "hasUncheckedTodo", "todoDone", "todoTotal", "resources")
MAX_PEOPLE = 100

NO_ACCESS = "이 노트를 열 권한이 없습니다."
NO_PERMISSION = "이 작업을 할 권한이 없습니다."


def raw_json(obj: Any) -> Response:
    """큰 노트를 돌려줄 때: FastAPI의 jsonable_encoder(본문 노드를 하나하나 훑어 json.dumps보다 몇 배 느림)를 건너뛴다.
    obj는 이미 JSON으로 읽은 값(dict·list·str·숫자)만 담아야 한다."""
    return Response(json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode(), media_type="application/json")


def note_row(c: sqlite3.Connection, owner: str, guid: str) -> sqlite3.Row | None:
    return c.execute("select usn, data from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)).fetchone()


def space_permission(c: sqlite3.Connection, owner: str, nb: str | None, user: User) -> str | None:
    """노트북이 든 스페이스에서 이 사용자가 받는 가장 큰 권한 (스페이스 주인은 full)"""
    if not nb:
        return None
    best: str | None = None
    for r in c.execute(
        """
        select s.owner_id, m.role from space_notebooks sn
          join spaces s on s.id = sn.space_id
          left join space_members m on m.space_id = s.id and m.email = ?
         where sn.owner_id = ? and sn.notebook_guid = ?
        """,
        (user.confirmed_email or "\x00", owner, nb),
    ):
        role = "full" if r["owner_id"] == user.id else r["role"]
        if role and (best is None or RANK[role] > RANK[best]):
            best = role
    return best


def access(c: sqlite3.Connection, owner: str, guid: str, user: User | None) -> str | None:
    """이 사용자의 권한: owner / full / modify / read / None"""
    if user is None:
        return None
    # 노트 전체(수 MB일 수 있음)를 파이썬에서 풀지 않고 노트북 번호만 꺼낸다
    row = c.execute(
        "select json_extract(data, '$.notebookGuid') from sync_entities where user_id = ? and kind = 'note' and guid = ?", (owner, guid)
    ).fetchone()
    if row is None:
        return None
    if owner == user.id:
        return "owner"
    if user.confirmed_email is None:
        return None
    r = c.execute("select permission from note_shares where owner_id = ? and note_guid = ? and email = ?", (owner, guid, user.confirmed_email)).fetchone()
    best = r["permission"] if r else None
    # 노트가 든 노트북을 공유받았으면 그 권한도 (둘 중 큰 것)
    nb = row[0] if isinstance(row[0], str) else None
    if nb:
        n = c.execute(
            "select permission from notebook_shares where owner_id = ? and notebook_guid = ? and email = ?", (owner, nb, user.confirmed_email)
        ).fetchone()
        if n and (best is None or RANK[n["permission"]] > RANK[best]):
            best = n["permission"]
        sp = space_permission(c, owner, nb, user)
        if sp and (best is None or RANK[sp] > RANK[best]):
            best = sp
    return best


def require(c: sqlite3.Connection, owner: str, guid: str, user: User, need: tuple[str, ...]) -> str:
    a = access(c, owner, guid, user)
    if a is None:
        raise HTTPException(403, NO_ACCESS)
    if a not in need:
        raise HTTPException(403, NO_PERMISSION)
    return a


def owner_email(c: sqlite3.Connection, owner: str) -> str:
    return c.execute("select email from users where id = ?", (owner,)).fetchone()["email"]


# 노트 목록용 요약 열 (e = sync_entities). active는 false일 때만 0 (없거나 true면 1)
NOTE_SUMMARY = (
    "json_extract(e.data, '$.title') as title, json_extract(e.data, '$.updated') as updated, "
    "substr(coalesce(json_extract(e.data, '$.contentText'), ''), 1, 200) as snippet, "
    "(json_type(e.data, '$.active') is not 'false') as active, "
    "json_extract(e.data, '$.attributes.lastEditedBy') as edited_by"
)


def is_active(d: dict[str, Any]) -> bool:
    return d.get("active", True) is not False


# 공유받은 사람·링크 방문자에게 보이는 일기 칸 (좌표·사진별 위치는 빼서 정확한 곳은 알리지 않는다)
DIARY_SHOWN = ("occurredAt", "placeName", "weather", "people", "mood")


def diary_view(d: dict[str, Any]) -> dict[str, Any] | None:
    di = d.get("diary")
    if not isinstance(di, dict):
        return None
    return {k: di[k] for k in DIARY_SHOWN if di.get(k) is not None}


def public_view(data: str, usn: int) -> dict[str, Any]:
    d = json.loads(data)
    out = {
        "guid": d.get("guid"),
        "title": d.get("title"),
        "content": d.get("content"),
        "updated": d.get("updated"),
        "created": d.get("created"),
        "contentLength": d.get("contentLength"),
        "lastEditedBy": (d.get("attributes") or {}).get("lastEditedBy"),
        "active": is_active(d),
        "usn": usn,
    }
    dv = diary_view(d)
    if dv is not None:
        out["diary"] = dv
    return out


def apply_patch(c: sqlite3.Connection, s: Settings, owner: str, guid: str, patch: Any, expected_usn: int, editor: str, actor: str | None = None) -> dict[str, Any]:
    """제목·본문만 골라 소유자 행에 합친다. 쓰기 트랜잭션 안에서 부른다.
    actor: 주인이 아닌 편집자('u:<id>' 또는 'link:<토큰>'). 새 첨부는 그 사람이 직접 올린 것만 허락한다."""
    if not isinstance(patch, dict):
        raise HTTPException(422, "잘못된 요청입니다.")
    clean = {k: v for k, v in patch.items() if k in PATCH_KEYS}
    if "title" in clean and (not isinstance(clean["title"], str) or len(clean["title"]) > 255):
        raise HTTPException(422, "제목이 올바르지 않습니다.")
    if "content" in clean and not isinstance(clean["content"], dict):
        raise HTTPException(422, "본문이 올바르지 않습니다.")
    if "contentText" in clean and not isinstance(clean["contentText"], str):
        raise HTTPException(422, "본문이 올바르지 않습니다.")
    if "resources" in clean and not isinstance(clean["resources"], list):
        raise HTTPException(422, "첨부 목록이 올바르지 않습니다.")
    try:
        size = len(db.dumps(clean).encode())
    except ValueError:
        raise HTTPException(422, "숫자가 아닌 값(NaN·Infinity)은 저장할 수 없습니다.") from None
    if size > MAX_ENTITY_BYTES:
        raise HTTPException(413, "노트가 너무 큽니다.")
    cur = note_row(c, owner, guid)
    if cur is None:
        raise HTTPException(404, "노트가 없습니다.")
    d = json.loads(cur["data"])
    if not is_active(d):
        raise HTTPException(409, "휴지통에 있는 노트는 고칠 수 없습니다.")
    if cur["usn"] != expected_usn:
        return {"ok": False, "note": public_view(cur["data"], cur["usn"])}
    old = cur["data"]
    d.update(clean)
    d["updated"] = now_ms()
    d["attributes"] = {**(d.get("attributes") or {}), "lastEditedBy": editor}
    data = db.dumps(d)
    if actor is not None:
        from .files import check_new_refs  # files가 이 모듈을 가져온다

        check_new_refs(c, owner, actor, old, data)
    history.record(c, s, owner, guid, old, cur["usn"], d)
    n = bump_usn(c, owner)
    c.execute(
        "update sync_entities set usn = ?, data = ? where user_id = ? and kind = 'note' and guid = ?",
        (n, data, owner, guid),
    )
    return {"ok": True, "usn": n}


# ───── 공유 설정 (소유자, 또는 full 권한을 받은 사람) ─────


@router.get("/notes/{owner}/{guid}/share")
def share_info(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        role = require(c, owner, guid, user, ("owner", "full"))
        link = c.execute("select token, permission from note_links where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()
        people = c.execute(
            "select email, permission from note_shares where owner_id = ? and note_guid = ? order by created_at, rowid", (owner, guid)
        ).fetchall()
        return {
            "role": role,
            "ownerEmail": owner_email(c, owner),
            "link": {"token": link["token"], "permission": link["permission"]} if link else None,
            "people": [{"email": p["email"], "permission": p["permission"]} for p in people],
        }


class LinkIn(BaseModel):
    permission: str


@router.put("/notes/{owner}/{guid}/share/link")
def share_link(owner: str, guid: str, body: LinkIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """none(끄기) / view / edit. 권한만 바꾸면 링크는 그대로, 끄고 다시 켜면 새 링크."""
    owner, guid = check_guid(owner), check_guid(guid)
    if body.permission not in ("none", *LINK):
        raise HTTPException(422, f"알 수 없는 권한: {body.permission}")
    with db.write(c):
        require(c, owner, guid, user, ("owner", "full"))
        if body.permission == "none":
            c.execute("delete from note_links where owner_id = ? and note_guid = ?", (owner, guid))
            return {"token": None}
        cur = c.execute("select token from note_links where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()
        if cur:
            c.execute("update note_links set permission = ? where token = ?", (body.permission, cur["token"]))
            return {"token": cur["token"]}
        token = secrets.token_hex(32)
        c.execute(
            "insert into note_links (token, owner_id, note_guid, permission, created_at) values (?, ?, ?, ?, ?)",
            (token, owner, guid, body.permission, now_ms()),
        )
        return {"token": token}


class InviteIn(BaseModel):
    email: str
    permission: str


@router.put("/notes/{owner}/{guid}/share/people")
def share_invite(owner: str, guid: str, body: InviteIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """사람 초대 또는 권한 바꾸기"""
    owner, guid = check_guid(owner), check_guid(guid)
    em = body.email.strip().lower()
    if body.permission not in PERSON:
        raise HTTPException(422, f"알 수 없는 권한: {body.permission}")
    with db.write(c):
        require(c, owner, guid, user, ("owner", "full"))
        if not EMAIL_RE.match(em) or len(em) > 320:
            raise HTTPException(422, "이메일 주소가 올바르지 않습니다.")
        if em == owner_email(c, owner):
            raise HTTPException(422, "노트 주인은 초대할 수 없습니다.")
        exists = c.execute("select 1 from note_shares where owner_id = ? and note_guid = ? and email = ?", (owner, guid, em)).fetchone()
        if exists:
            c.execute("update note_shares set permission = ? where owner_id = ? and note_guid = ? and email = ?", (body.permission, owner, guid, em))
        else:
            count = c.execute("select count(*) from note_shares where owner_id = ? and note_guid = ?", (owner, guid)).fetchone()[0]
            if count >= MAX_PEOPLE:
                raise HTTPException(422, f"한 노트는 {MAX_PEOPLE}명까지 공유할 수 있습니다.")
            c.execute(
                "insert into note_shares (owner_id, note_guid, email, permission, invited_by, created_at) values (?, ?, ?, ?, ?, ?)",
                (owner, guid, em, body.permission, user.id, now_ms()),
            )
    return {"ok": True}


@router.delete("/notes/{owner}/{guid}/share/people")
def share_remove(owner: str, guid: str, email: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """공유 끊기 (설정 권한이 있거나, 받은 사람이 스스로 나갈 때)"""
    owner, guid = check_guid(owner), check_guid(guid)
    em = email.strip().lower()
    with db.write(c):
        a = access(c, owner, guid, user)
        if a is None or (a not in ("owner", "full") and em != user.confirmed_email):
            raise HTTPException(403, NO_PERMISSION)
        c.execute("delete from note_shares where owner_id = ? and note_guid = ? and email = ?", (owner, guid, em))
    return {"ok": True}


@router.get("/shares/mine")
def my_shared(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """내가 공유해 둔 노트 guid 목록 (노트 화면에 '공유 중' 표시용)"""
    rows = c.execute(
        "select note_guid from note_shares where owner_id = ?1 union select note_guid from note_links where owner_id = ?1", (user.id,)
    ).fetchall()
    return [r[0] for r in rows]


# ───── 받은 사람 ─────


@router.get("/shares/with-me")
def shared_with_me(user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    """나와 공유된 노트 목록 (휴지통에 들어간 노트는 빼고)"""
    em = user.confirmed_email
    if em is None:
        return []
    # 목록에 필요한 값만 SQLite에서 꺼낸다 (노트 본문 전체를 파이썬 dict로 풀지 않음)
    rows = c.execute(
        f"""
        select s.owner_id, u.email as owner_email, s.note_guid, s.permission, {NOTE_SUMMARY}
          from note_shares s
          join sync_entities e on e.user_id = s.owner_id and e.kind = 'note' and e.guid = s.note_guid
          join users u on u.id = s.owner_id
         where s.email = ? and s.owner_id <> ?
        """,
        (em, user.id),
    ).fetchall()
    out = []
    for r in rows:
        if r["active"] == 0:
            continue
        out.append({
            "owner": r["owner_id"], "ownerEmail": r["owner_email"], "guid": r["note_guid"], "permission": r["permission"],
            "title": r["title"], "updated": r["updated"], "snippet": r["snippet"] or "",
        })
    out.sort(key=lambda x: x["updated"] or 0, reverse=True)
    return out


# 편집자가 이미 정당하게 받을 수 있었던 첨부: 공유 노트를 열 때 그 노트에 든 해시를 shared_uploads에 적어 둔다.
# 그래야 '지우고 저장 → 실행 취소로 되살려 저장'이나 같은 주인의 다른 공유 노트에서 복사해 붙이기가 막히지 않는다(files.check_new_refs).
# 노트를 열 때마다(1분마다 새로 고침) 쓰지 않도록 하루에 한 번만 적는다.
GRANT_EVERY_MS = 24 * 3600_000
_granted: dict[tuple[str, str, str], int] = {}


def grant_seen(c: sqlite3.Connection, owner: str, actor: str, data: str) -> None:
    from .files import referenced_in  # files가 이 모듈을 가져온다

    t = now_ms()
    fresh = [h for h in referenced_in(data) if t - _granted.get((owner, actor, h), 0) > GRANT_EVERY_MS]
    if not fresh:
        return
    with db.write(c):
        c.executemany(
            "insert into shared_uploads (owner_id, actor, hash, created_at) values (?, ?, ?, ?)"
            " on conflict (owner_id, actor, hash) do update set created_at = excluded.created_at",
            [(owner, actor, h, t) for h in fresh],
        )
    if len(_granted) > 50_000:
        _granted.clear()
    for h in fresh:
        _granted[(owner, actor, h)] = t


@router.get("/notes/{owner}/{guid}")
def shared_get(owner: str, guid: str, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.read(c):
        a = require(c, owner, guid, user, ("owner", "full", "modify", "read"))
        row = note_row(c, owner, guid)
        out = raw_json({"permission": a, "ownerEmail": owner_email(c, owner), "note": public_view(row["data"], row["usn"])})
    if a != "owner":
        grant_seen(c, owner, f"u:{user.id}", row["data"])
    return out


class SaveIn(BaseModel):
    patch: Any
    expectedUsn: int


@router.put("/notes/{owner}/{guid}")
def shared_save(owner: str, guid: str, body: SaveIn, user: User = Depends(current_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    owner, guid = check_guid(owner), check_guid(guid)
    with db.write(c):
        role = require(c, owner, guid, user, ("owner", "full", "modify"))
        actor = None if role == "owner" else f"u:{user.id}"
        return apply_patch(c, s, owner, guid, body.patch, body.expectedUsn, user.confirmed_email or "공유받은 사람", actor)


# ───── 링크 방문자 (로그인 없이) ─────

LINK_GONE = "링크가 없거나 공유가 꺼졌습니다."

# 로그인 없이 링크로 고치기·첨부 올리기: 링크만 알면 누구나 하므로 IP마다 횟수를 둔다 (주인의 디스크를 채우지 못하게)
public_writes = RateLimiter(300, 15 * 60)


def limit_public_write(request: Request, s: Settings) -> None:
    if s.rate_limit:
        public_writes.check(f"public:{client_ip(request)}")


@router.get("/public/{token}")
def public_get(token: str, c: sqlite3.Connection = Depends(conn)):
    with db.read(c):
        link = c.execute("select owner_id, note_guid, permission from note_links where token = ?", (token,)).fetchone()
        row = link and note_row(c, link["owner_id"], link["note_guid"])
        if not row or not is_active(json.loads(row["data"])):
            raise HTTPException(404, LINK_GONE)
        view = public_view(row["data"], row["usn"])
    if link["permission"] == "edit":
        grant_seen(c, link["owner_id"], f"link:{token}", row["data"])
    view.pop("lastEditedBy")  # 링크 방문자에게는 함께 고친 사람의 이메일을 보이지 않는다
    return raw_json({"permission": link["permission"], "note": view})


@router.put("/public/{token}")
def public_save(token: str, body: SaveIn, request: Request, user: User | None = Depends(lenient_user), c: sqlite3.Connection = Depends(conn), s: Settings = Depends(settings)):
    limit_public_write(request, s)
    with db.write(c):
        link = c.execute("select owner_id, note_guid, permission from note_links where token = ?", (token,)).fetchone()
        if link is None:
            raise HTTPException(404, LINK_GONE)
        if link["permission"] != "edit":
            raise HTTPException(403, "보기만 할 수 있는 링크입니다.")
        editor = (user.confirmed_email if user else None) or "링크로 연 사람"
        return apply_patch(c, s, link["owner_id"], link["note_guid"], body.patch, body.expectedUsn, editor, f"link:{token}")
