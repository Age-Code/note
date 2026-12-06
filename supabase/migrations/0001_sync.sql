-- note 앱 서버 동기화 (USN 방식, 구현 명세 ① §7)
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 Run 하면 됩니다. 여러 번 실행해도 안전합니다.
--
-- 구조
--   sync_accounts  사용자별 updateCount(최고 USN)와 fullSyncBefore
--   sync_entities  노트·노트북·태그·저장된 검색 (kind + guid, 본문은 data jsonb)
--   sync_expunged  영구 삭제된 객체 (다른 기기가 지우도록 USN과 함께 남김)
-- 클라이언트는 테이블에 직접 쓰지 않고 아래 함수 4개만 부른다. 함수가 사용자 행을 잠가 USN을 1씩 올린다.

create table if not exists public.sync_accounts (
  user_id uuid primary key references auth.users (id) on delete cascade,
  update_count bigint not null default 0,
  full_sync_before bigint not null default 0
);

create table if not exists public.sync_entities (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search')),
  guid uuid not null,
  usn bigint not null,
  data jsonb not null,
  primary key (user_id, kind, guid)
);
create index if not exists sync_entities_user_usn on public.sync_entities (user_id, usn);

create table if not exists public.sync_expunged (
  user_id uuid not null references auth.users (id) on delete cascade,
  kind text not null check (kind in ('note', 'notebook', 'tag', 'search')),
  guid uuid not null,
  usn bigint not null,
  primary key (user_id, kind, guid)
);
create index if not exists sync_expunged_user_usn on public.sync_expunged (user_id, usn);

-- 행 수준 보안: 자기 행만 읽기, 쓰기는 함수로만
alter table public.sync_accounts enable row level security;
alter table public.sync_entities enable row level security;
alter table public.sync_expunged enable row level security;

drop policy if exists "own rows" on public.sync_accounts;
drop policy if exists "own rows" on public.sync_entities;
drop policy if exists "own rows" on public.sync_expunged;
create policy "own rows" on public.sync_accounts for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on public.sync_entities for select to authenticated using (user_id = (select auth.uid()));
create policy "own rows" on public.sync_expunged for select to authenticated using (user_id = (select auth.uid()));

revoke all on public.sync_accounts, public.sync_entities, public.sync_expunged from anon, authenticated;
grant select on public.sync_accounts, public.sync_entities, public.sync_expunged to authenticated;

-- 로그인한 사용자 id (없으면 오류)
create or replace function public.note_uid() returns uuid
language plpgsql stable set search_path = '' as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception '로그인이 필요합니다' using errcode = '28000'; end if;
  return uid;
end $$;

-- 사용자 행을 만들고 잠근다 (같은 사용자의 업로드를 한 줄로 세움)
create or replace function public.note_lock_account(uid uuid) returns void
language plpgsql set search_path = '' as $$
begin
  insert into public.sync_accounts (user_id) values (uid) on conflict (user_id) do nothing;
  perform 1 from public.sync_accounts where user_id = uid for update;
end $$;

-- getSyncState
create or replace function public.note_sync_state() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  a public.sync_accounts;
begin
  select * into a from public.sync_accounts where user_id = uid;
  return jsonb_build_object(
    'currentTime', floor(extract(epoch from clock_timestamp()) * 1000)::bigint,
    'updateCount', coalesce(a.update_count, 0),
    'fullSyncBefore', coalesce(a.full_sync_before, 0)
  );
end $$;

-- getFilteredSyncChunk: afterUSN 다음부터 USN 순서로 최대 maxEntries개
create or replace function public.note_sync_chunk(after_usn bigint, max_entries integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  lim integer := least(greatest(coalesce(max_entries, 100), 1), 500);
  total bigint;
  result jsonb;
begin
  select coalesce((select update_count from public.sync_accounts where user_id = uid), 0) into total;
  with ch as (
    (select e.usn, e.kind, e.guid, e.data, false as gone
       from public.sync_entities e where e.user_id = uid and e.usn > after_usn order by e.usn limit lim)
    union all
    (select x.usn, x.kind, x.guid, null::jsonb, true
       from public.sync_expunged x where x.user_id = uid and x.usn > after_usn order by x.usn limit lim)
    order by usn
    limit lim
  )
  select jsonb_build_object(
    'chunkHighUSN', coalesce(max(usn), after_usn),
    'updateCount', total,
    'items', coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'entity', data || jsonb_build_object('usn', usn, 'dirty', false)) order by usn) filter (where not gone), '[]'::jsonb),
    'expunged', coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'guid', guid, 'usn', usn) order by usn) filter (where gone), '[]'::jsonb)
  ) into result from ch;
  return result;
end $$;

-- createNote/updateNoteIfUsnMatches: 서버 USN이 expected_usn과 같을 때만 저장
create or replace function public.note_upload(p_kind text, p_entity jsonb, p_expected_usn bigint) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  g uuid := (p_entity ->> 'guid')::uuid;
  cur public.sync_entities;
  n bigint;
begin
  if p_kind not in ('note', 'notebook', 'tag', 'search') then raise exception '알 수 없는 종류: %', p_kind; end if;
  if octet_length(p_entity::text) > 12 * 1024 * 1024 then raise exception '노트가 너무 큽니다'; end if;
  perform public.note_lock_account(uid);
  select * into cur from public.sync_entities where user_id = uid and kind = p_kind and guid = g;
  if found and cur.usn <> p_expected_usn then
    return jsonb_build_object('ok', false, 'server', cur.data || jsonb_build_object('usn', cur.usn, 'dirty', false));
  end if;
  update public.sync_accounts set update_count = update_count + 1 where user_id = uid returning update_count into n;
  insert into public.sync_entities (user_id, kind, guid, usn, data)
  values (uid, p_kind, g, n, p_entity - 'usn' - 'dirty')
  on conflict (user_id, kind, guid) do update set usn = excluded.usn, data = excluded.data;
  -- 다른 기기에서 지운 뒤 이 기기에서 고친 것이면 되살린다
  delete from public.sync_expunged where user_id = uid and kind = p_kind and guid = g;
  return jsonb_build_object('ok', true, 'usn', n);
end $$;

-- expungeNote/Notebook/Tag/Search
create or replace function public.note_expunge(p_kind text, p_guid uuid) returns bigint
language plpgsql security definer set search_path = '' as $$
declare
  uid uuid := public.note_uid();
  n bigint;
begin
  if p_kind not in ('note', 'notebook', 'tag', 'search') then raise exception '알 수 없는 종류: %', p_kind; end if;
  perform public.note_lock_account(uid);
  update public.sync_accounts set update_count = update_count + 1 where user_id = uid returning update_count into n;
  delete from public.sync_entities where user_id = uid and kind = p_kind and guid = p_guid;
  insert into public.sync_expunged (user_id, kind, guid, usn) values (uid, p_kind, p_guid, n)
  on conflict (user_id, kind, guid) do update set usn = excluded.usn;
  return n;
end $$;

revoke all on function public.note_uid(), public.note_lock_account(uuid) from public, anon, authenticated;
revoke all on function public.note_sync_state(), public.note_sync_chunk(bigint, integer),
  public.note_upload(text, jsonb, bigint), public.note_expunge(text, uuid) from public, anon;
grant execute on function public.note_sync_state(), public.note_sync_chunk(bigint, integer),
  public.note_upload(text, jsonb, bigint), public.note_expunge(text, uuid) to authenticated;
