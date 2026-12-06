-- =====================================================================
-- Updates feed, team chat, pay rates, and the P&L API.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

create extension if not exists pgcrypto with schema extensions;

-- ---------------------------------------------------------------------
-- Shared helpers
-- ---------------------------------------------------------------------

create or replace function public.is_active_user()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and active);
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and active and role = 'admin');
$$;

-- Names of active coworkers (for chat). Only names and roles — no pay or contact info.
create or replace function public.team_directory()
returns table (id uuid, full_name text, role public.user_role)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.full_name, p.role
  from public.profiles p
  where p.active and public.is_active_user()
  order by p.full_name;
$$;

-- ---------------------------------------------------------------------
-- Pay rates (used for labor cost)
-- ---------------------------------------------------------------------

alter table public.profiles add column hourly_rate numeric(10, 2) check (hourly_rate >= 0);
-- Each shift remembers the rate at clock-in, so raises don't rewrite old P&L numbers.
alter table public.time_entries add column hourly_rate numeric(10, 2) check (hourly_rate >= 0);

grant update (hourly_rate) on public.profiles to authenticated;

-- Same rules as before, plus: only an admin may change their own pay rate.
create or replace function public.guard_profile_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_my_role public.user_role;
begin
  -- Changes made from the Supabase dashboard / SQL editor have no signed-in user.
  if (select auth.uid()) is null then
    return new;
  end if;

  select role into v_my_role from public.profiles where id = (select auth.uid());

  if new.role is distinct from old.role and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change roles';
  end if;
  if new.id = (select auth.uid())
     and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception 'You cannot change your own role or approval';
  end if;
  if new.id = (select auth.uid())
     and new.hourly_rate is distinct from old.hourly_rate
     and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change their own pay rate';
  end if;
  return new;
end;
$$;

create or replace function public.stamp_shift_rate()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.hourly_rate is null then
    select hourly_rate into new.hourly_rate from public.profiles where id = new.user_id;
  end if;
  return new;
end;
$$;

create trigger time_entries_stamp_rate
  before insert on public.time_entries
  for each row execute function public.stamp_shift_rate();

-- ---------------------------------------------------------------------
-- Updates feed (company announcements)
-- ---------------------------------------------------------------------

create table public.posts (
  id          uuid primary key default gen_random_uuid(),
  author_id   uuid references public.profiles (id) on delete set null,
  title       text not null check (char_length(title) between 1 and 200),
  body        text not null default '' check (char_length(body) <= 10000),
  pinned      boolean not null default false,
  created_at  timestamptz not null default now()
);
create index posts_created on public.posts (created_at desc);

create table public.post_reads (
  post_id  uuid not null references public.posts (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  read_at  timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index post_reads_user on public.post_reads (user_id);

alter table public.posts enable row level security;
alter table public.post_reads enable row level security;

create policy "Active users read posts" on public.posts
  for select to authenticated using ((select public.is_active_user()));
create policy "Managers write posts" on public.posts
  for insert to authenticated
  with check ((select public.is_manager()) and author_id = (select auth.uid()));
create policy "Managers edit posts" on public.posts
  for update to authenticated
  using ((select public.is_manager())) with check ((select public.is_manager()));
create policy "Managers delete posts" on public.posts
  for delete to authenticated using ((select public.is_manager()));

create policy "See own reads or managers see all" on public.post_reads
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_manager()));

grant select, insert, update, delete on public.posts to authenticated;
grant select on public.post_reads to authenticated;

create or replace function public.mark_posts_read(p_post_ids uuid[])
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.post_reads (post_id, user_id)
  select unnest(p_post_ids), (select auth.uid())
  where public.is_active_user()
  on conflict do nothing;
$$;

-- ---------------------------------------------------------------------
-- Team chat (1-on-1 and groups)
-- ---------------------------------------------------------------------

create table public.conversations (
  id               uuid primary key default gen_random_uuid(),
  is_group         boolean not null default false,
  name             text check (not is_group or char_length(name) between 1 and 100),
  direct_key       text unique, -- "<smaller uuid>:<larger uuid>" for 1-on-1 chats
  created_by       uuid references public.profiles (id) on delete set null,
  created_at       timestamptz not null default now(),
  last_message_at  timestamptz not null default now()
);

create table public.conversation_members (
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  user_id          uuid not null references public.profiles (id) on delete cascade,
  last_read_at     timestamptz not null default now(),
  joined_at        timestamptz not null default now(),
  primary key (conversation_id, user_id)
);
create index conversation_members_user on public.conversation_members (user_id);

create table public.messages (
  id               bigint generated always as identity primary key,
  conversation_id  uuid not null references public.conversations (id) on delete cascade,
  sender_id        uuid references public.profiles (id) on delete set null,
  body             text not null check (char_length(body) between 1 and 4000),
  created_at       timestamptz not null default now()
);
create index messages_conversation_time on public.messages (conversation_id, created_at desc);

create or replace function public.is_member(p_conversation_id uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conversation_id and user_id = (select auth.uid())
  );
$$;

alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.messages enable row level security;

create policy "Members see their conversations" on public.conversations
  for select to authenticated using ((select public.is_member(id)));
create policy "Members see who is in their conversations" on public.conversation_members
  for select to authenticated using ((select public.is_member(conversation_id)));
create policy "Members read messages" on public.messages
  for select to authenticated using ((select public.is_member(conversation_id)));
create policy "Members send messages as themselves" on public.messages
  for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and (select public.is_member(conversation_id))
    and (select public.is_active_user())
  );

grant select on public.conversations, public.conversation_members to authenticated;
grant select, insert on public.messages to authenticated;

-- Bump the conversation and mark it read for the sender.
create or replace function public.after_message_insert()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  update public.conversations set last_message_at = new.created_at where id = new.conversation_id;
  update public.conversation_members set last_read_at = new.created_at
  where conversation_id = new.conversation_id and user_id = new.sender_id;
  return new;
end;
$$;

create trigger messages_after_insert
  after insert on public.messages
  for each row execute function public.after_message_insert();

-- Open (or create) a private chat with one coworker.
create or replace function public.start_direct_chat(p_other_user uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me  uuid := (select auth.uid());
  v_key text;
  v_id  uuid;
begin
  if not public.is_active_user() then
    raise exception 'Your account is not active';
  end if;
  if p_other_user = v_me then
    raise exception 'You cannot start a chat with yourself';
  end if;
  if not exists (select 1 from public.profiles where id = p_other_user and active) then
    raise exception 'That person is not an active team member';
  end if;

  v_key := least(v_me::text, p_other_user::text) || ':' || greatest(v_me::text, p_other_user::text);

  insert into public.conversations (is_group, direct_key, created_by)
  values (false, v_key, v_me)
  on conflict (direct_key) do nothing;

  select id into v_id from public.conversations where direct_key = v_key;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_id, v_me), (v_id, p_other_user)
  on conflict do nothing;

  return v_id;
end;
$$;

-- Managers create group chats (e.g. one per job site or team).
create or replace function public.create_group_chat(p_name text, p_member_ids uuid[])
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me uuid := (select auth.uid());
  v_id uuid;
begin
  if not public.is_manager() then
    raise exception 'Only managers can create group chats';
  end if;

  insert into public.conversations (is_group, name, created_by)
  values (true, trim(p_name), v_me)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id)
  select v_id, p.id from public.profiles p
  where p.active and (p.id = v_me or p.id = any (p_member_ids))
  on conflict do nothing;

  return v_id;
end;
$$;

-- Managers add people to an existing group.
create or replace function public.add_group_members(p_conversation_id uuid, p_member_ids uuid[])
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_manager() then
    raise exception 'Only managers can add people to group chats';
  end if;
  if not exists (select 1 from public.conversations where id = p_conversation_id and is_group) then
    raise exception 'Group chat not found';
  end if;
  insert into public.conversation_members (conversation_id, user_id)
  select p_conversation_id, p.id from public.profiles p
  where p.active and p.id = any (p_member_ids)
  on conflict do nothing;
end;
$$;

create or replace function public.mark_conversation_read(p_conversation_id uuid)
returns void
language sql security definer
set search_path = ''
as $$
  update public.conversation_members
  set last_read_at = now()
  where conversation_id = p_conversation_id and user_id = (select auth.uid());
$$;

-- Chat list for the signed-in user, newest first, with unread counts.
create or replace function public.my_conversations()
returns table (
  id uuid,
  is_group boolean,
  title text,
  member_count integer,
  last_message_at timestamptz,
  last_message text,
  unread integer
)
language sql stable security definer
set search_path = ''
as $$
  select
    c.id,
    c.is_group,
    case when c.is_group then c.name else coalesce((
      select nullif(p.full_name, '')
      from public.conversation_members om
      join public.profiles p on p.id = om.user_id
      where om.conversation_id = c.id and om.user_id <> me.user_id
      limit 1
    ), 'Unnamed') end,
    (select count(*)::int from public.conversation_members cm where cm.conversation_id = c.id),
    c.last_message_at,
    (select m.body from public.messages m where m.conversation_id = c.id order by m.created_at desc limit 1),
    (select count(*)::int from public.messages m
      where m.conversation_id = c.id
        and m.created_at > me.last_read_at
        and m.sender_id is distinct from me.user_id)
  from public.conversations c
  join public.conversation_members me
    on me.conversation_id = c.id and me.user_id = (select auth.uid())
  order by c.last_message_at desc;
$$;

-- Badge counts for the navigation bar.
create or replace function public.my_unread_counts()
returns table (updates integer, chats integer)
language sql stable security definer
set search_path = ''
as $$
  select
    (select count(*)::int from public.posts po
      where public.is_active_user()
        and po.created_at >= (select created_at from public.profiles where id = (select auth.uid()))
        and po.author_id is distinct from (select auth.uid())
        and not exists (select 1 from public.post_reads r where r.post_id = po.id and r.user_id = (select auth.uid()))),
    (select count(*)::int from public.messages m
      join public.conversation_members me
        on me.conversation_id = m.conversation_id and me.user_id = (select auth.uid())
      where m.created_at > me.last_read_at and m.sender_id is distinct from me.user_id);
$$;

-- ---------------------------------------------------------------------
-- API keys for your other business software
-- ---------------------------------------------------------------------

create table public.api_keys (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (char_length(name) between 1 and 100),
  key_prefix    text not null,
  key_hash      text not null unique, -- only a SHA-256 hash is stored, never the key itself
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  last_used_at  timestamptz,
  revoked_at    timestamptz
);

alter table public.api_keys enable row level security;
create policy "Admins see API keys" on public.api_keys
  for select to authenticated using ((select public.is_admin()));
grant select (id, name, key_prefix, created_by, created_at, last_used_at, revoked_at)
  on public.api_keys to authenticated;

-- Returns the new key ONCE. Only its hash is saved.
create or replace function public.create_api_key(p_name text)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_key text := 'tc_' || encode(extensions.gen_random_bytes(24), 'hex');
begin
  if not public.is_admin() then
    raise exception 'Only an admin can create API keys';
  end if;
  insert into public.api_keys (name, key_prefix, key_hash, created_by)
  values (trim(p_name), left(v_key, 11), encode(extensions.digest(v_key, 'sha256'), 'hex'), (select auth.uid()));
  return v_key;
end;
$$;

create or replace function public.revoke_api_key(p_id uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can revoke API keys';
  end if;
  update public.api_keys set revoked_at = now() where id = p_id and revoked_at is null;
end;
$$;

-- Checks the X-Api-Key request header. Internal only.
create or replace function public.api_authenticate()
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_key text := coalesce(current_setting('request.headers', true), '{}')::json ->> 'x-api-key';
  v_id  uuid;
begin
  if v_key is null or v_key = '' then
    raise exception 'Missing X-Api-Key header' using errcode = '28000';
  end if;
  update public.api_keys
  set last_used_at = now()
  where key_hash = encode(extensions.digest(v_key, 'sha256'), 'hex') and revoked_at is null
  returning id into v_id;
  if v_id is null then
    raise exception 'Invalid or revoked API key' using errcode = '28000';
  end if;
  return v_id;
end;
$$;

-- P&L: labor hours and cost per day per job site (completed shifts only).
-- Days follow p_timezone; a shift counts on the day it started.
create or replace function public.api_labor_summary(
  p_from date,
  p_to date,
  p_timezone text default 'America/New_York'
)
returns table (
  work_date date,
  job_site_id uuid,
  job_site_name text,
  employees integer,
  shifts integer,
  hours numeric,
  labor_cost numeric
)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.api_authenticate();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'p_from and p_to must be dates no more than 366 days apart';
  end if;

  return query
  select
    (te.clock_in_at at time zone p_timezone)::date,
    te.job_site_id,
    s.name,
    count(distinct te.user_id)::int,
    count(*)::int,
    round(sum(extract(epoch from te.clock_out_at - te.clock_in_at) / 3600), 2),
    round(sum(extract(epoch from te.clock_out_at - te.clock_in_at) / 3600
              * coalesce(te.hourly_rate, p.hourly_rate, 0)), 2)
  from public.time_entries te
  join public.profiles p on p.id = te.user_id
  left join public.job_sites s on s.id = te.job_site_id
  where te.clock_out_at is not null
    and (te.clock_in_at at time zone p_timezone)::date between p_from and p_to
  group by 1, 2, 3
  order by 1, 3;
end;
$$;

-- P&L detail: every shift in the range (open shifts have no clock-out, hours or cost yet).
create or replace function public.api_shifts(
  p_from date,
  p_to date,
  p_timezone text default 'America/New_York'
)
returns table (
  shift_id uuid,
  work_date date,
  employee_id uuid,
  employee_name text,
  job_site_id uuid,
  job_site_name text,
  clock_in_at timestamptz,
  clock_out_at timestamptz,
  hours numeric,
  hourly_rate numeric,
  labor_cost numeric,
  clocked_out_on_site boolean
)
language plpgsql security definer
set search_path = ''
as $$
#variable_conflict use_column
begin
  perform public.api_authenticate();
  if p_from is null or p_to is null or p_to < p_from or p_to - p_from > 366 then
    raise exception 'p_from and p_to must be dates no more than 366 days apart';
  end if;

  return query
  select
    te.id,
    (te.clock_in_at at time zone p_timezone)::date,
    te.user_id,
    p.full_name,
    te.job_site_id,
    s.name,
    te.clock_in_at,
    te.clock_out_at,
    round(extract(epoch from te.clock_out_at - te.clock_in_at) / 3600, 2),
    coalesce(te.hourly_rate, p.hourly_rate),
    round(extract(epoch from te.clock_out_at - te.clock_in_at) / 3600
          * coalesce(te.hourly_rate, p.hourly_rate, 0), 2),
    te.clock_out_inside
  from public.time_entries te
  join public.profiles p on p.id = te.user_id
  left join public.job_sites s on s.id = te.job_site_id
  where (te.clock_in_at at time zone p_timezone)::date between p_from and p_to
  order by te.clock_in_at;
end;
$$;

-- ---------------------------------------------------------------------
-- Who may call which function
-- ---------------------------------------------------------------------

revoke execute on function public.api_authenticate() from public, anon, authenticated;

revoke execute on function public.api_labor_summary(date, date, text) from public;
revoke execute on function public.api_shifts(date, date, text) from public;
grant execute on function public.api_labor_summary(date, date, text) to anon, authenticated;
grant execute on function public.api_shifts(date, date, text) to anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.is_active_user()',
    'public.is_admin()',
    'public.team_directory()',
    'public.mark_posts_read(uuid[])',
    'public.is_member(uuid)',
    'public.start_direct_chat(uuid)',
    'public.create_group_chat(text, uuid[])',
    'public.add_group_members(uuid, uuid[])',
    'public.mark_conversation_read(uuid)',
    'public.my_conversations()',
    'public.my_unread_counts()',
    'public.create_api_key(text)',
    'public.revoke_api_key(uuid)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Real-time: push these changes to open screens instantly
-- ---------------------------------------------------------------------

alter publication supabase_realtime add table
  public.profiles,
  public.job_sites,
  public.posts,
  public.post_reads,
  public.conversations,
  public.conversation_members,
  public.messages;
