-- 위험물 앱 동기화용. Supabase > SQL Editor 에 통째로 붙여넣고 Run 하세요.
create table if not exists sync_state (code text primary key, data jsonb not null, ts bigint not null);
create table if not exists sync_ink (code text not null, qid text not null, strokes jsonb not null, ts bigint not null, primary key (code, qid));
alter table sync_state enable row level security;
alter table sync_ink enable row level security;
-- 표에는 직접 접근 못 하고, 코드를 아는 사람만 아래 함수로 읽고 쓸 수 있어요.

create or replace function sync_get(p_code text) returns jsonb
language sql security definer set search_path = public as $$
  select data from sync_state where code = p_code and length(p_code) >= 19;
$$;

create or replace function sync_put(p_code text, p_data jsonb, p_ts bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(p_code) < 19 then raise exception 'bad code'; end if;
  insert into sync_state(code, data, ts) values (p_code, p_data, p_ts)
  on conflict (code) do update set data = excluded.data, ts = excluded.ts;
end $$;

create or replace function ink_list(p_code text, p_since bigint) returns table(qid text, strokes jsonb, ts bigint)
language sql security definer set search_path = public as $$
  select i.qid, i.strokes, i.ts from sync_ink i where i.code = p_code and i.ts > p_since and length(p_code) >= 19;
$$;

create or replace function ink_put(p_code text, p_qid text, p_strokes jsonb, p_ts bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if length(p_code) < 19 then raise exception 'bad code'; end if;
  insert into sync_ink(code, qid, strokes, ts) values (p_code, p_qid, p_strokes, p_ts)
  on conflict (code, qid) do update set strokes = excluded.strokes, ts = excluded.ts
  where sync_ink.ts < excluded.ts;
end $$;

revoke all on function sync_get(text), sync_put(text, jsonb, bigint), ink_list(text, bigint), ink_put(text, text, jsonb, bigint) from public;
grant execute on function sync_get(text), sync_put(text, jsonb, bigint), ink_list(text, bigint), ink_put(text, text, jsonb, bigint) to anon, authenticated;
