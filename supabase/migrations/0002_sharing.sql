-- note 앱 노트 공유 (구현 명세 ③ §6)
-- 0001_sync.sql 다음에 SQL Editor에 붙여 넣고 Run 하면 됩니다. 여러 번 실행해도 안전합니다.
--
-- 사람 초대  note_shares  이메일 + 권한 read(보기) / modify(편집) / full(편집 + 다른 사람 초대)
-- 링크 공유  note_links   링크 있는 누구나 view(보기) / edit(편집). 로그인 없이 열린다.
--
-- 공유된 노트는 소유자의 sync_entities 행 하나뿐이다. 받은 사람이 고치면 소유자의 USN이 올라가
-- 소유자의 기기들은 평소 동기화로 바뀐 내용을 받는다. 동시에 고치면 USN 비교로 늦게 온 쪽이 거절된다.
-- 테이블은 행 수준 보안을 켜고 정책을 두지 않아 직접 읽거나 쓸 수 없다. 모두 아래 함수로만 다룬다.

create table if not exists public.note_shares (
  owner_id uuid not null references auth.users (id) on delete cascade,
  note_guid uuid not null,
  email text not null check (email = lower(email) and length(email) between 3 and 320),
  permission text not null check (permission in ('read', 'modify', 'full')),
  invited_by uuid,
  created_at timestamptz not null default now(),
  primary key (owner_id, note_guid, email)
);
create index if not exists note_shares_email on public.note_shares (email);

create table if not exists public.note_links (
  token text primary key check (length(token) >= 32),
  owner_id uuid not null references auth.users (id) on delete cascade,
  note_guid uuid not null,
  permission text not null check (permission in ('view', 'edit')),
  created_at timestamptz not null default now(),
  unique (owner_id, note_guid)
);

alter table public.note_shares enable row level security;
alter table public.note_links enable row level security;
revoke all on public.note_shares, public.note_links from anon, authenticated;

-- 노트를 영구 삭제하면 공유도 함께 지운다
create or replace function public.note_unshare_on_delete() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.kind = 'note' then
    delete from public.note_shares where owner_id = old.user_id and note_guid = old.guid;
    delete from public.note_links where owner_id = old.user_id and note_guid = old.guid;
  end if;
  return old;
end $$;
drop trigger if exists note_unshare_on_delete on public.sync_entities;
create trigger note_unshare_on_delete after delete on public.sync_entities
  for each row execute function public.note_unshare_on_delete();

-- 확인된 이메일 (확인 전이면 null — 남의 주소로 가입해 공유를 가로채지 못하게)
create or replace function public.note_my_email(uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select lower(u.email) from auth.users u where u.id = uid and u.email_confirmed_at is not null
$$;

-- 이 사용자의 권한: owner / full / modify / read / null
create or replace function public.note_access(p_owner uuid, p_guid uuid, uid uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  em text;
  perm text;
begin
  if uid is null then return null; end if;
  if not exists (select 1 from public.sync_entities where user_id = p_owner and kind = 'note' and guid = p_guid) then return null; end if;
  if p_owner = uid then return 'owner'; end if;
  em := public.note_my_email(uid);
  if em is null then return null; end if;
  select s.permission into perm from public.note_shares s where s.owner_id = p_owner and s.note_guid = p_guid and s.email = em;
  return perm;
end $$;

create or replace function public.note_require(p_owner uuid, p_guid uuid, uid uuid, need text[]) returns text
language plpgsql stable security definer set search_path = '' as $$
declare a text := public.note_access(p_owner, p_guid, uid);
begin
  if a is null then raise exception '이 노트를 열 권한이 없습니다' using errcode = '42501'; end if;
  if not (a = any (need)) then raise exception '이 작업을 할 권한이 없습니다' using errcode = '42501'; end if;
  return a;
end $$;

-- 받은 사람·링크 방문자가 보는 노트 모양
create or replace function public.note_public_view(d jsonb, u bigint) returns jsonb
language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'guid', d -> 'guid', 'title', d -> 'title', 'content', d -> 'content', 'updated', d -> 'updated',
    'created', d -> 'created', 'contentLength', d -> 'contentLength', 'lastEditedBy', d #> '{attributes,lastEditedBy}',
    'active', coalesce((d ->> 'active')::boolean, true), 'usn', u)
$$;

-- 내용 고치기: 제목·본문과 거기서 계산한 값만 받아 소유자 행에 합친다
create or replace function public.note_apply_patch(p_owner uuid, p_guid uuid, p_patch jsonb, p_expected_usn bigint, p_editor text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  cur public.sync_entities;
  clean jsonb;
  n bigint;
begin
  if jsonb_typeof(p_patch) <> 'object' then raise exception '잘못된 요청입니다'; end if;
  if octet_length(p_patch::text) > 12 * 1024 * 1024 then raise exception '노트가 너무 큽니다'; end if;
  select coalesce(jsonb_object_agg(key, value), '{}'::jsonb) into clean from jsonb_each(p_patch)
   where key in ('title', 'content', 'contentText', 'contentHash', 'contentLength', 'hasTodo', 'hasCheckedTodo', 'hasUncheckedTodo', 'todoDone', 'todoTotal');
  if clean ? 'title' and (jsonb_typeof(clean -> 'title') <> 'string' or length(clean ->> 'title') > 255) then raise exception '제목이 올바르지 않습니다'; end if;
  if clean ? 'content' and jsonb_typeof(clean -> 'content') <> 'object' then raise exception '본문이 올바르지 않습니다'; end if;
  if clean ? 'contentText' and jsonb_typeof(clean -> 'contentText') <> 'string' then raise exception '본문이 올바르지 않습니다'; end if;

  perform public.note_lock_account(p_owner);
  select * into cur from public.sync_entities where user_id = p_owner and kind = 'note' and guid = p_guid;
  if not found then raise exception '노트가 없습니다' using errcode = 'P0002'; end if;
  if not coalesce((cur.data ->> 'active')::boolean, true) then raise exception '휴지통에 있는 노트는 고칠 수 없습니다'; end if;
  if cur.usn <> p_expected_usn then
    return jsonb_build_object('ok', false, 'note', public.note_public_view(cur.data, cur.usn));
  end if;
  update public.sync_accounts set update_count = update_count + 1 where user_id = p_owner returning update_count into n;
  update public.sync_entities
     set usn = n,
         data = data || clean || jsonb_build_object(
           'updated', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
           'attributes', coalesce(data -> 'attributes', '{}'::jsonb) || jsonb_build_object('lastEditedBy', p_editor))
   where user_id = p_owner and kind = 'note' and guid = p_guid;
  return jsonb_build_object('ok', true, 'usn', n);
end $$;

-- ───── 공유 설정 (소유자, 또는 full 권한을 받은 사람) ─────

-- 공유 상태: 링크와 초대한 사람들
create or replace function public.note_share_info(p_owner uuid, p_guid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  a text := public.note_require(p_owner, p_guid, uid, array['owner', 'full']);
  l public.note_links;
begin
  select * into l from public.note_links where owner_id = p_owner and note_guid = p_guid;
  return jsonb_build_object(
    'role', a,
    'ownerEmail', (select lower(email) from auth.users where id = p_owner),
    'link', case when l.token is null then null else jsonb_build_object('token', l.token, 'permission', l.permission) end,
    'people', coalesce((select jsonb_agg(jsonb_build_object('email', s.email, 'permission', s.permission) order by s.created_at)
                          from public.note_shares s where s.owner_id = p_owner and s.note_guid = p_guid), '[]'::jsonb));
end $$;

-- 링크 공유: none(끄기) / view / edit. 권한만 바꾸면 링크는 그대로, 끄고 다시 켜면 새 링크.
create or replace function public.note_share_link(p_owner uuid, p_guid uuid, p_permission text) returns text
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  t text;
begin
  perform public.note_require(p_owner, p_guid, uid, array['owner', 'full']);
  if p_permission = 'none' then
    delete from public.note_links where owner_id = p_owner and note_guid = p_guid;
    return null;
  end if;
  if p_permission not in ('view', 'edit') then raise exception '알 수 없는 권한: %', p_permission; end if;
  t := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  insert into public.note_links (token, owner_id, note_guid, permission) values (t, p_owner, p_guid, p_permission)
  on conflict (owner_id, note_guid) do update set permission = excluded.permission
  returning token into t;
  return t;
end $$;

-- 사람 초대 또는 권한 바꾸기
create or replace function public.note_share_invite(p_owner uuid, p_guid uuid, p_email text, p_permission text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  em text := lower(trim(p_email));
begin
  perform public.note_require(p_owner, p_guid, uid, array['owner', 'full']);
  if p_permission not in ('read', 'modify', 'full') then raise exception '알 수 없는 권한: %', p_permission; end if;
  if em !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception '이메일 주소가 올바르지 않습니다'; end if;
  if em = (select lower(email) from auth.users where id = p_owner) then raise exception '노트 주인은 초대할 수 없습니다'; end if;
  if (select count(*) from public.note_shares where owner_id = p_owner and note_guid = p_guid) >= 100 then
    raise exception '한 노트는 100명까지 공유할 수 있습니다';
  end if;
  insert into public.note_shares (owner_id, note_guid, email, permission, invited_by) values (p_owner, p_guid, em, p_permission, uid)
  on conflict (owner_id, note_guid, email) do update set permission = excluded.permission;
end $$;

-- 공유 끊기 (설정 권한이 있거나, 받은 사람이 스스로 나갈 때)
create or replace function public.note_share_remove(p_owner uuid, p_guid uuid, p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  em text := lower(trim(p_email));
  a text := public.note_access(p_owner, p_guid, uid);
begin
  if a is null or (a not in ('owner', 'full') and em is distinct from public.note_my_email(uid)) then
    raise exception '이 작업을 할 권한이 없습니다' using errcode = '42501';
  end if;
  delete from public.note_shares where owner_id = p_owner and note_guid = p_guid and email = em;
end $$;

-- 내가 공유해 둔 노트 guid 목록 (노트 화면에 '공유됨' 표시용)
create or replace function public.note_my_shared() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(distinct g), '[]'::jsonb) from (
    select note_guid as g from public.note_shares where owner_id = public.note_uid()
    union select note_guid from public.note_links where owner_id = public.note_uid()) x
$$;

-- ───── 받은 사람 ─────

-- 나와 공유된 노트 목록 (휴지통에 들어간 노트는 빼고)
create or replace function public.note_shared_with_me() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  em text := public.note_my_email(uid);
begin
  if em is null then return '[]'::jsonb; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
             'owner', s.owner_id, 'ownerEmail', lower(u.email), 'guid', s.note_guid, 'permission', s.permission,
             'title', e.data -> 'title', 'updated', e.data -> 'updated', 'snippet', left(e.data ->> 'contentText', 200))
           order by (e.data ->> 'updated')::bigint desc)
      from public.note_shares s
      join public.sync_entities e on e.user_id = s.owner_id and e.kind = 'note' and e.guid = s.note_guid
      join auth.users u on u.id = s.owner_id
     where s.email = em and s.owner_id <> uid and coalesce((e.data ->> 'active')::boolean, true)), '[]'::jsonb);
end $$;

create or replace function public.note_shared_get(p_owner uuid, p_guid uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  a text := public.note_require(p_owner, p_guid, uid, array['owner', 'full', 'modify', 'read']);
  e public.sync_entities;
begin
  select * into e from public.sync_entities where user_id = p_owner and kind = 'note' and guid = p_guid;
  return jsonb_build_object('permission', a, 'ownerEmail', (select lower(email) from auth.users where id = p_owner),
                            'note', public.note_public_view(e.data, e.usn));
end $$;

create or replace function public.note_shared_save(p_owner uuid, p_guid uuid, p_patch jsonb, p_expected_usn bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public.note_uid();
begin
  perform public.note_require(p_owner, p_guid, uid, array['owner', 'full', 'modify']);
  return public.note_apply_patch(p_owner, p_guid, p_patch, p_expected_usn, coalesce(public.note_my_email(uid), '공유받은 사람'));
end $$;

-- ───── 링크 방문자 (로그인 없이) ─────

create or replace function public.note_public_get(p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  l public.note_links;
  e public.sync_entities;
begin
  select * into l from public.note_links where token = p_token;
  if not found then return null; end if;
  select * into e from public.sync_entities where user_id = l.owner_id and kind = 'note' and guid = l.note_guid;
  if not found or not coalesce((e.data ->> 'active')::boolean, true) then return null; end if;
  -- 링크 방문자에게는 함께 고친 사람의 이메일을 보이지 않는다
  return jsonb_build_object('permission', l.permission, 'note', public.note_public_view(e.data, e.usn) - 'lastEditedBy');
end $$;

create or replace function public.note_public_save(p_token text, p_patch jsonb, p_expected_usn bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  l public.note_links;
  uid uuid := auth.uid();
begin
  select * into l from public.note_links where token = p_token;
  if not found then raise exception '링크가 없거나 공유가 꺼졌습니다' using errcode = 'P0002'; end if;
  if l.permission <> 'edit' then raise exception '보기만 할 수 있는 링크입니다' using errcode = '42501'; end if;
  return public.note_apply_patch(l.owner_id, l.note_guid, p_patch, p_expected_usn,
                                 coalesce(case when uid is not null then public.note_my_email(uid) end, '링크로 연 사람'));
end $$;

-- 권한: 내부 함수는 아무도 직접 못 부르고, 나머지는 로그인한 사용자만. 링크 함수 둘만 anon도.
revoke all on function public.note_unshare_on_delete(), public.note_my_email(uuid), public.note_access(uuid, uuid, uuid),
  public.note_require(uuid, uuid, uuid, text[]), public.note_public_view(jsonb, bigint),
  public.note_apply_patch(uuid, uuid, jsonb, bigint, text) from public, anon, authenticated;
revoke all on function public.note_share_info(uuid, uuid), public.note_share_link(uuid, uuid, text),
  public.note_share_invite(uuid, uuid, text, text), public.note_share_remove(uuid, uuid, text), public.note_my_shared(),
  public.note_shared_with_me(), public.note_shared_get(uuid, uuid), public.note_shared_save(uuid, uuid, jsonb, bigint),
  public.note_public_get(text), public.note_public_save(text, jsonb, bigint) from public, anon;
grant execute on function public.note_share_info(uuid, uuid), public.note_share_link(uuid, uuid, text),
  public.note_share_invite(uuid, uuid, text, text), public.note_share_remove(uuid, uuid, text), public.note_my_shared(),
  public.note_shared_with_me(), public.note_shared_get(uuid, uuid), public.note_shared_save(uuid, uuid, jsonb, bigint)
  to authenticated;
grant execute on function public.note_public_get(text), public.note_public_save(text, jsonb, bigint) to anon, authenticated;
