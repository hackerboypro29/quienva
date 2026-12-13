-- QuiénVa — anonymous 18+ random text/video chat
-- Made for a fresh, standalone Supabase project: creates ONLY new qv_
-- objects. No Auth or storage setup needed. For an already-live QuiénVa
-- database, run language-matching-migration.sql instead of this file.
-- No accounts, no email, no stored chat messages or video.
-- Browser access is RPC-only: anon/authenticated get no table access at all,
-- so the queue and reports cannot be listed or dumped from the client.

create table if not exists public.qv_devices (
  device_id uuid primary key,
  secret_hash text not null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

create table if not exists public.qv_rooms (
  room_id uuid primary key default gen_random_uuid(),
  mode text not null check (mode in ('text', 'video', 'question')),
  device_a uuid not null references public.qv_devices(device_id),
  device_b uuid not null references public.qv_devices(device_id),
  common_interests text[] not null default '{}',
  prompt_idx integer not null default 0,
  created_at timestamptz not null default now(),
  ended_at timestamptz,
  ended_by uuid
);

create table if not exists public.qv_queue (
  ticket_id uuid primary key default gen_random_uuid(),
  device_id uuid not null references public.qv_devices(device_id),
  mode text not null check (mode in ('text', 'video', 'question')),
  -- lang = own interface language ('any' only from cached old clients);
  -- want_lang = the other person's language they picked, or 'any'.
  lang text not null constraint qv_queue_lang_check check (lang in (
      'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
      'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko', 'any')),
  want_lang text not null default 'any'
    constraint qv_queue_want_lang_check check (want_lang in (
      'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
      'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko', 'any')),
  interests text[] not null default '{}',
  blocked_ids uuid[] not null default '{}',
  status text not null default 'waiting' check (status in ('waiting', 'matched', 'ended')),
  room_id uuid references public.qv_rooms(room_id) on delete set null,
  created_at timestamptz not null default now(),
  heartbeat_at timestamptz not null default now()
);

create table if not exists public.qv_reports (
  id uuid primary key default gen_random_uuid(),
  room_id uuid references public.qv_rooms(room_id) on delete set null,
  reporter_id uuid not null references public.qv_devices(device_id),
  reported_id uuid not null references public.qv_devices(device_id),
  reason text not null check (reason in
    ('nudity', 'minor', 'harassment', 'spam', 'recording', 'other')),
  details text check (details is null or char_length(details) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists qv_queue_waiting_idx
  on public.qv_queue (mode, created_at) where status = 'waiting';
create index if not exists qv_queue_device_idx on public.qv_queue (device_id);
create index if not exists qv_reports_reported_idx
  on public.qv_reports (reported_id, created_at);

alter table public.qv_devices enable row level security;
alter table public.qv_rooms enable row level security;
alter table public.qv_queue enable row level security;
alter table public.qv_reports enable row level security;
-- No RLS policies on purpose, and no table grants: only the
-- security-definer RPCs below can touch these tables.
revoke all on public.qv_devices, public.qv_rooms, public.qv_queue, public.qv_reports
  from public, anon, authenticated;

-- ---------- internal helpers (not callable from the browser) ----------

create or replace function public.qv_verify_device(p_device uuid, p_secret text)
returns void language plpgsql security definer set search_path = public as $$
declare v_hash text; v_stored text;
begin
  if p_device is null or p_secret is null or char_length(p_secret) < 32 then
    raise exception 'qv_bad_device';
  end if;
  v_hash := encode(sha256(convert_to(p_secret, 'UTF8')), 'hex');
  insert into public.qv_devices (device_id, secret_hash)
    values (p_device, v_hash) on conflict (device_id) do nothing;
  select secret_hash into v_stored from public.qv_devices where device_id = p_device;
  if v_stored is distinct from v_hash then raise exception 'qv_bad_device'; end if;
  update public.qv_devices set last_seen_at = now()
    where device_id = p_device and last_seen_at < now() - interval '1 minute';
end $$;

create or replace function public.qv_clean_interests(p_items text[])
returns text[] language plpgsql immutable as $$
declare v_out text[] := '{}'; v_item text; v_clean text;
begin
  if p_items is null then return v_out; end if;
  foreach v_item in array p_items loop
    v_clean := lower(trim(regexp_replace(coalesce(v_item, ''), '\s+', ' ', 'g')));
    if char_length(v_clean) between 1 and 30 and not (v_clean = any(v_out)) then
      v_out := v_out || v_clean;
    end if;
    exit when cardinality(v_out) >= 8;
  end loop;
  return v_out;
end $$;

create or replace function public.qv_common(p_a text[], p_b text[])
returns text[] language sql immutable as $$
  select coalesce(array_agg(x), '{}')
  from (select unnest(p_a) intersect select unnest(p_b)) as s(x)
$$;

create or replace function public.qv_state_json(p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.qv_queue; r public.qv_rooms;
begin
  select * into t from public.qv_queue where ticket_id = p_ticket;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if t.room_id is null then
    return jsonb_build_object('status', t.status, 'ticket_id', t.ticket_id);
  end if;
  select * into r from public.qv_rooms where room_id = t.room_id;
  return jsonb_build_object(
    'status', case when r.ended_at is not null then 'ended' else 'matched' end,
    'ticket_id', t.ticket_id,
    'room_id', r.room_id,
    'mode', r.mode,
    'partner_id', case when r.device_a = t.device_id then r.device_b else r.device_a end,
    'initiator', r.device_a = t.device_id,
    'common_interests', to_jsonb(r.common_interests),
    'prompt_idx', r.prompt_idx,
    'ended_by_me', r.ended_by is not distinct from t.device_id
  );
end $$;

create or replace function public.qv_is_language(p_code text)
returns boolean language sql immutable as $$
  select p_code is not null and p_code in (
    'es', 'en', 'pt', 'fr', 'it', 'de', 'nl', 'sv', 'pl', 'cs', 'ro', 'uk', 'ru',
    'el', 'tr', 'ar', 'he', 'hi', 'id', 'vi', 'th', 'zh-CN', 'ja', 'ko')
$$;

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

revoke all on function public.qv_verify_device(uuid, text),
  public.qv_clean_interests(text[]), public.qv_common(text[], text[]),
  public.qv_state_json(uuid), public.qv_is_language(text),
  public.qv_try_match(uuid)
  from public, anon, authenticated;

-- ---------- public RPCs (the only browser entry points) ----------

create or replace function public.qv_health()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object('ok', true)
$$;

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

create or replace function public.qv_poll(p_device uuid, p_secret text, p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.qv_queue;
begin
  perform public.qv_verify_device(p_device, p_secret);
  update public.qv_queue set heartbeat_at = now()
    where ticket_id = p_ticket and device_id = p_device
    returning * into t;
  if not found then return jsonb_build_object('status', 'gone'); end if;
  if t.status = 'waiting' then perform public.qv_try_match(p_ticket); end if;
  return public.qv_state_json(p_ticket);
end $$;

create or replace function public.qv_leave(p_device uuid, p_secret text, p_ticket uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t public.qv_queue;
begin
  perform public.qv_verify_device(p_device, p_secret);
  select * into t from public.qv_queue
    where ticket_id = p_ticket and device_id = p_device;
  if not found then return jsonb_build_object('ok', true); end if;
  if t.room_id is null then
    delete from public.qv_queue where ticket_id = p_ticket;
  else
    update public.qv_rooms
      set ended_at = coalesce(ended_at, now()),
          ended_by = coalesce(ended_by, p_device)
      where room_id = t.room_id;
    update public.qv_queue set status = 'ended' where ticket_id = p_ticket;
  end if;
  return jsonb_build_object('ok', true);
end $$;

create or replace function public.qv_report(
  p_device uuid, p_secret text, p_room uuid, p_reason text,
  p_details text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r public.qv_rooms; v_reported uuid; v_recent integer;
begin
  perform public.qv_verify_device(p_device, p_secret);
  select * into r from public.qv_rooms where room_id = p_room;
  if not found or p_device not in (r.device_a, r.device_b) then
    raise exception 'qv_bad_request';
  end if;
  select count(*) into v_recent from public.qv_reports
    where reporter_id = p_device and created_at > now() - interval '1 hour';
  if v_recent >= 20 then raise exception 'qv_rate_limited'; end if;
  v_reported := case when r.device_a = p_device then r.device_b else r.device_a end;
  insert into public.qv_reports (room_id, reporter_id, reported_id, reason, details)
    values (p_room, p_device, v_reported,
            case when p_reason in ('nudity','minor','harassment','spam','recording')
                 then p_reason else 'other' end,
            left(p_details, 500));
  update public.qv_rooms
    set ended_at = coalesce(ended_at, now()), ended_by = coalesce(ended_by, p_device)
    where room_id = p_room;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.qv_health(),
  public.qv_join_queue(uuid, text, text, text, text[], uuid[], text),
  public.qv_poll(uuid, text, uuid), public.qv_leave(uuid, text, uuid),
  public.qv_report(uuid, text, uuid, text, text)
  from public;
grant execute on function public.qv_health(),
  public.qv_join_queue(uuid, text, text, text, text[], uuid[], text),
  public.qv_poll(uuid, text, uuid), public.qv_leave(uuid, text, uuid),
  public.qv_report(uuid, text, uuid, text, text)
  to anon, authenticated;
