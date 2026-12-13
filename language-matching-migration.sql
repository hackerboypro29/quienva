-- QuiénVa — 24-language two-way matching (migration for the LIVE project)
-- Paste this whole file into the Supabase SQL Editor of the quienva project
-- and run it once, BEFORE deploying the new website code. It is safe to run
-- again: the column/backfill only happen the first time, constraints and
-- functions are replaced with the same definitions, and no rooms, devices,
-- reports or queue rows are deleted.
--
-- Before: qv_queue.lang was one field in ('es', 'en', 'any') that mixed up
--   "my language" and "the language I want".
-- After:  lang      = the person's OWN interface language (one of the 24
--                     codes; 'any' only from cached old clients)
--         want_lang = the other person's language they picked, or 'any'
-- A match now needs BOTH sides satisfied, with no language fallback ever:
--   (A.want_lang = 'any' or B.lang = A.want_lang)
--   and (B.want_lang = 'any' or A.lang = B.want_lang)

begin;

-- 1. New column, backfilled from the old single field (first run only, so a
--    re-run can never overwrite real choices made by the new website).
do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'qv_queue'
       and column_name = 'want_lang'
  ) then
    alter table public.qv_queue
      add column want_lang text not null default 'any';
    update public.qv_queue set want_lang = lang;
  end if;
end $$;

-- 2. Drop whatever single-column check constraints lang / want_lang have now
--    (the old inline one was probably qv_queue_lang_check, but do not rely
--    on the name), then add the named 24-codes-plus-'any' checks.
do $$
declare c record;
begin
  for c in
    select con.conname
      from pg_constraint con
     where con.conrelid = 'public.qv_queue'::regclass
       and con.contype = 'c'
       and (select array_agg(a.attname::text order by a.attname::text)
              from unnest(con.conkey) as k(attnum)
              join pg_attribute a
                on a.attrelid = con.conrelid and a.attnum = k.attnum)
           in (array['lang'], array['want_lang'])
  loop
    execute format('alter table public.qv_queue drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.qv_queue
  add constraint qv_queue_lang_check check (lang in (
      'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
      'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko', 'any'));
alter table public.qv_queue
  add constraint qv_queue_want_lang_check check (want_lang in (
      'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
      'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko', 'any'));

-- 3. The 24 supported codes, exactly as in src/lib/i18n.js (note 'zh-CN').
create or replace function public.qv_is_language(p_code text)
returns boolean language sql immutable as $$
  select p_code is not null and p_code in (
    'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
    'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko')
$$;

-- 4. Strict two-way language matching; mode, blocks, heartbeat and the
--    ~8-second interest relaxation are otherwise unchanged.
-- Atomic matching: our ticket row is locked, the partner row is taken
-- FOR UPDATE SKIP LOCKED, so two people can never be matched twice.
-- Language is strict and two-way, with NO fallback ever: each side's
-- want_lang must be 'any' or exactly the other side's own lang. Common
-- interests win first; after ~8 seconds (or with no interests) the
-- interest preference relaxes, but language, mode and blocks never do.
create or replace function public.qv_try_match(p_ticket uuid)
returns void language plpgsql security definer set search_path = public as $$
declare t public.qv_queue; v_cand record; v_room uuid; v_fallback boolean;
begin
  select * into t from public.qv_queue where ticket_id = p_ticket for update;
  if not found or t.status <> 'waiting' then return; end if;
  v_fallback := cardinality(t.interests) = 0
             or t.created_at < now() - interval '8 seconds';

  select q.ticket_id, q.device_id,
         public.qv_common(q.interests, t.interests) as common
    into v_cand
    from public.qv_queue q
   where q.status = 'waiting'
     and q.ticket_id <> t.ticket_id
     and q.device_id <> t.device_id
     and q.mode = t.mode
     and q.heartbeat_at > now() - interval '20 seconds'
     and (t.want_lang = 'any' or q.lang = t.want_lang)
     and (q.want_lang = 'any' or t.lang = q.want_lang)
     and not (q.device_id = any(t.blocked_ids))
     and not (t.device_id = any(q.blocked_ids))
     and (cardinality(public.qv_common(q.interests, t.interests)) > 0
          or v_fallback
          or cardinality(q.interests) = 0
          or q.created_at < now() - interval '8 seconds')
   order by cardinality(public.qv_common(q.interests, t.interests)) desc,
            q.created_at asc
   limit 1
   for update of q skip locked;
  if not found then return; end if;

  insert into public.qv_rooms (mode, device_a, device_b, common_interests, prompt_idx)
    values (t.mode, t.device_id, v_cand.device_id, v_cand.common,
            floor(random() * 12)::integer)
    returning room_id into v_room;
  update public.qv_queue set status = 'matched', room_id = v_room
    where ticket_id in (t.ticket_id, v_cand.ticket_id);
end $$;

revoke all on function public.qv_is_language(text), public.qv_try_match(uuid)
  from public, anon, authenticated;

-- 5. Join RPC: drop the old 6-argument signature so PostgREST can never be
--    ambiguous, then recreate with p_want_lang last and defaulting to null.
--    New clients send own + want; cached old clients omit p_want_lang and
--    their old ('es', 'en', 'any') field becomes both own and want.
drop function if exists public.qv_join_queue(uuid, text, text, text, text[], uuid[]);

-- p_lang is the caller's OWN language (the interface language they have
-- selected); p_want_lang is the other person's language they picked
-- ('any' or one of the 24 codes). Cached old clients send only p_lang in
-- ('es', 'en', 'any') and no p_want_lang: that single old field becomes
-- both own and want. A legacy own 'any' therefore only ever satisfies a
-- want of 'any' under the two-way rule in qv_try_match.
create or replace function public.qv_join_queue(
  p_device uuid, p_secret text, p_mode text, p_lang text,
  p_interests text[] default '{}', p_blocked uuid[] default '{}',
  p_want_lang text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_ticket uuid; v_own text; v_want text;
begin
  if p_mode is null or p_mode not in ('text', 'video', 'question') then
    raise exception 'qv_bad_request';
  end if;
  if p_want_lang is null then
    if p_lang is null or p_lang not in ('es', 'en', 'any') then
      raise exception 'qv_bad_request';
    end if;
    v_own := p_lang; v_want := p_lang;
  else
    if not public.qv_is_language(p_lang)
       or not (p_want_lang = 'any' or public.qv_is_language(p_want_lang)) then
      raise exception 'qv_bad_request';
    end if;
    v_own := p_lang; v_want := p_want_lang;
  end if;
  perform public.qv_verify_device(p_device, p_secret);
  -- stale cleanup on every join: dead waiting tickets and old rows
  delete from public.qv_queue
    where (status = 'waiting' and heartbeat_at < now() - interval '45 seconds')
       or created_at < now() - interval '2 days';
  delete from public.qv_queue where device_id = p_device and status = 'waiting';
  insert into public.qv_queue (device_id, mode, lang, want_lang, interests, blocked_ids)
    values (p_device, p_mode, v_own, v_want, public.qv_clean_interests(p_interests),
            (coalesce(p_blocked, '{}'))[1:500])
    returning ticket_id into v_ticket;
  perform public.qv_try_match(v_ticket);
  return public.qv_state_json(v_ticket);
end $$;

revoke all on function
  public.qv_join_queue(uuid, text, text, text, text[], uuid[], text)
  from public;
grant execute on function
  public.qv_join_queue(uuid, text, text, text, text[], uuid[], text)
  to anon, authenticated;

commit;

-- Tell PostgREST to pick up the new RPC signature right away.
notify pgrst, 'reload schema';

-- Verification: want_lang_column / new_join_queue / old_signature_gone must
-- all be true, and both checks must list the 24 codes plus 'any'.
select
  exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'qv_queue'
       and column_name = 'want_lang' and is_nullable = 'NO'
  ) as want_lang_column,
  (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.qv_queue'::regclass
      and conname = 'qv_queue_lang_check') as lang_check,
  (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.qv_queue'::regclass
      and conname = 'qv_queue_want_lang_check') as want_lang_check,
  to_regprocedure(
    'public.qv_join_queue(uuid, text, text, text, text[], uuid[], text)')
    is not null as new_join_queue,
  to_regprocedure(
    'public.qv_join_queue(uuid, text, text, text, text[], uuid[])')
    is null as old_signature_gone;
