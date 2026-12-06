-- =====================================================================
-- Companies + teams.
--
--   * Several companies share this database. Each person can belong to
--     one or more companies, with their own role, approval, pay rate and
--     Face ID / selfie excuses PER COMPANY.
--   * Everyone works "inside" one company at a time (profiles.current_company_id).
--     Every screen only shows that company's data; switching is one tap.
--   * Teams inside a company (Kitchen, Nursing...). Each team gets its own
--     group chat automatically, and tasks can be assigned to a team.
--   * New people join with a company code / invite link and wait for approval.
--
-- Your existing data moves into the first company ("My company" — rename it
-- in Settings).
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- Everything runs as one unit: if anything fails, nothing is changed.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Companies and memberships
-- ---------------------------------------------------------------------

create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(name) between 1 and 100),
  -- Code new employees enter (or get in their invite link) to ask to join.
  join_code   text not null unique
              default upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8)),
  created_at  timestamptz not null default now()
);

create table public.company_members (
  company_id      uuid not null references public.companies (id) on delete cascade,
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            public.user_role not null default 'employee',
  active          boolean not null default false, -- waiting for approval until true
  hourly_rate     numeric(10, 2) check (hourly_rate >= 0),
  face_id_exempt  boolean not null default false,
  selfie_exempt   boolean not null default false,
  created_at      timestamptz not null default now(),
  primary key (company_id, user_id)
);
create index company_members_user on public.company_members (user_id);

alter table public.profiles
  add column current_company_id uuid references public.companies (id) on delete set null;

-- company_id on everything that belongs to a company
alter table public.job_sites      add column company_id uuid references public.companies (id) on delete cascade;
alter table public.time_entries   add column company_id uuid references public.companies (id) on delete cascade;
alter table public.location_pings add column company_id uuid references public.companies (id) on delete cascade;
alter table public.posts          add column company_id uuid references public.companies (id) on delete cascade;
alter table public.conversations  add column company_id uuid references public.companies (id) on delete cascade;
alter table public.api_keys       add column company_id uuid references public.companies (id) on delete cascade;
alter table public.tasks          add column company_id uuid references public.companies (id) on delete cascade;
alter table public.task_occurrences add column company_id uuid references public.companies (id) on delete cascade;
alter table public.notifications  add column company_id uuid references public.companies (id) on delete cascade;
alter table public.company_settings add column company_id uuid references public.companies (id) on delete cascade;

-- ---------------------------------------------------------------------
-- 2. Move existing data into the first company
-- ---------------------------------------------------------------------

do $$
declare
  v uuid;
begin
  insert into public.companies (name) values ('My company') returning id into v;

  insert into public.company_members
    (company_id, user_id, role, active, hourly_rate, face_id_exempt, selfie_exempt, created_at)
  select v, id, role, active, hourly_rate, face_id_exempt, selfie_exempt, created_at
  from public.profiles;

  update public.profiles set current_company_id = v;

  update public.job_sites        set company_id = v;
  update public.time_entries     set company_id = v;
  update public.location_pings   set company_id = v;
  update public.posts            set company_id = v;
  update public.conversations    set company_id = v;
  update public.api_keys         set company_id = v;
  update public.tasks            set company_id = v;
  update public.task_occurrences set company_id = v;
  update public.notifications    set company_id = v;
  update public.company_settings set company_id = v;

  -- 1-on-1 chats are now per company.
  update public.conversations set direct_key = v::text || ':' || direct_key where direct_key is not null;
end;
$$;

alter table public.job_sites        alter column company_id set not null;
alter table public.time_entries     alter column company_id set not null;
alter table public.location_pings   alter column company_id set not null;
alter table public.posts            alter column company_id set not null;
alter table public.conversations    alter column company_id set not null;
alter table public.api_keys         alter column company_id set not null;
alter table public.tasks            alter column company_id set not null;
alter table public.task_occurrences alter column company_id set not null;
-- notifications.company_id may stay empty (= shown in every company).

-- Settings: one row per company instead of a single row.
alter table public.company_settings drop constraint company_settings_pkey;
alter table public.company_settings drop column id;
alter table public.company_settings alter column company_id set not null;
alter table public.company_settings add primary key (company_id);

create index job_sites_company on public.job_sites (company_id);
create index time_entries_company_clock_in on public.time_entries (company_id, clock_in_at desc);
create index posts_company on public.posts (company_id, created_at desc);
create index conversations_company on public.conversations (company_id);
create index tasks_company on public.tasks (company_id);
create index task_occurrences_company_due on public.task_occurrences (company_id, due_at desc);
create index notifications_company on public.notifications (user_id, company_id);

-- Role / approval / pay / excuses now live on company_members.
-- (The old profile columns are kept only as history and are no longer used.)
revoke update (role, active, hourly_rate, face_id_exempt, selfie_exempt) on public.profiles from authenticated;

-- ---------------------------------------------------------------------
-- 3. Who am I working for right now?
-- ---------------------------------------------------------------------

create or replace function public.current_company_id()
returns uuid
language sql stable security definer
set search_path = ''
as $$
  select current_company_id from public.profiles where id = (select auth.uid());
$$;

create or replace function public.is_active_user()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.company_members m
    where m.user_id = (select auth.uid()) and m.company_id = public.current_company_id() and m.active
  );
$$;

create or replace function public.is_manager()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.company_members m
    where m.user_id = (select auth.uid()) and m.company_id = public.current_company_id()
      and m.active and m.role in ('admin', 'manager')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.company_members m
    where m.user_id = (select auth.uid()) and m.company_id = public.current_company_id()
      and m.active and m.role = 'admin'
  );
$$;

-- Is this person (active or waiting) in the company I'm working in?
create or replace function public.in_current_company(p_user uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.company_members m
    where m.user_id = p_user and m.company_id = public.current_company_id()
  );
$$;

create or replace function public.is_company_member(p_company uuid)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.company_members m
    where m.company_id = p_company and m.user_id = (select auth.uid())
  );
$$;

-- New rows go into the company you're working in.
alter table public.job_sites     alter column company_id set default public.current_company_id();
alter table public.time_entries  alter column company_id set default public.current_company_id();
alter table public.posts         alter column company_id set default public.current_company_id();
alter table public.conversations alter column company_id set default public.current_company_id();
alter table public.api_keys      alter column company_id set default public.current_company_id();
alter table public.tasks         alter column company_id set default public.current_company_id();

-- Location points and task items take the company of their shift / task.
create or replace function public.set_company_from_parent()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_table_name = 'location_pings' then
    select company_id into new.company_id from public.time_entries where id = new.time_entry_id;
  elsif tg_table_name = 'task_occurrences' then
    select company_id into new.company_id from public.tasks where id = new.task_id;
  end if;
  return new;
end;
$$;

create trigger location_pings_company before insert on public.location_pings
  for each row execute function public.set_company_from_parent();
create trigger task_occurrences_company before insert on public.task_occurrences
  for each row execute function public.set_company_from_parent();

-- ---------------------------------------------------------------------
-- 4. Joining, creating and switching companies
-- ---------------------------------------------------------------------

create or replace function public.notify_managers(p_company uuid, p_kind text, p_title text, p_body text, p_link text)
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, company_id, kind, title, body, link)
  select m.user_id, p_company, p_kind, p_title, p_body, p_link
  from public.company_members m
  where m.company_id = p_company and m.active and m.role in ('admin', 'manager');
$$;

drop function public.notify_managers(text, text, text, text);

-- My companies, for the switcher at the top.
create or replace function public.my_companies()
returns table (
  id uuid,
  name text,
  role public.user_role,
  active boolean,
  is_current boolean,
  hourly_rate numeric,
  face_id_exempt boolean,
  selfie_exempt boolean,
  join_code text,
  unread integer
)
language sql stable security definer
set search_path = ''
as $$
  select
    c.id, c.name, m.role, m.active,
    c.id = public.current_company_id(),
    m.hourly_rate, m.face_id_exempt, m.selfie_exempt,
    case when m.active and m.role in ('admin', 'manager') then c.join_code end,
    (select count(*)::int from public.notifications n
      where n.user_id = m.user_id and n.company_id = c.id and n.read_at is null)
  from public.company_members m
  join public.companies c on c.id = m.company_id
  where m.user_id = (select auth.uid())
  order by c.created_at;
$$;

create or replace function public.switch_company(p_company uuid)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if not public.is_company_member(p_company) then
    raise exception 'You are not part of that company';
  end if;
  update public.profiles set current_company_id = p_company where id = (select auth.uid());
end;
$$;

create or replace function public.create_company(p_name text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_id  uuid;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if nullif(trim(p_name), '') is null then
    raise exception 'Enter a company name';
  end if;
  insert into public.companies (name) values (trim(p_name)) returning id into v_id;
  insert into public.company_members (company_id, user_id, role, active) values (v_id, v_uid, 'admin', true);
  insert into public.company_settings (company_id) values (v_id);
  update public.profiles set current_company_id = v_id where id = v_uid;
  return v_id;
end;
$$;

-- Ask to join a company with its code. A manager then approves.
create or replace function public.join_company(p_code text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_id   uuid;
  v_new  boolean;
  v_name text;
begin
  select id into v_id from public.companies where join_code = upper(trim(p_code));
  if v_id is null then
    raise exception 'That company code was not found. Check it with your manager.';
  end if;

  insert into public.company_members (company_id, user_id) values (v_id, v_uid)
  on conflict do nothing;
  v_new := found;
  update public.profiles set current_company_id = v_id where id = v_uid;

  if v_new then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(v_id, 'join_request', 'New employee waiting for approval',
      coalesce(nullif(v_name, ''), 'Someone') || ' asked to join. Approve them in Employees.', 'employees');
  end if;
  return v_id;
end;
$$;

-- Admins can make a new code (the old invite link stops working).
create or replace function public.reset_join_code()
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code text := upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8));
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change the company code';
  end if;
  update public.companies set join_code = v_code where id = public.current_company_id();
  return v_code;
end;
$$;

-- New sign-ups: profile, plus a join request if they used a company code.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code    text := upper(trim(coalesce(new.raw_user_meta_data ->> 'join_code', '')));
  v_name    text := coalesce(new.raw_user_meta_data ->> 'full_name', '');
  v_company uuid;
begin
  insert into public.profiles (id, full_name, phone, role, active)
  values (new.id, v_name, new.phone, 'employee', false);

  if v_code <> '' then
    select id into v_company from public.companies where join_code = v_code;
    if v_company is not null then
      insert into public.company_members (company_id, user_id) values (v_company, new.id);
      update public.profiles set current_company_id = v_company where id = new.id;
      perform public.notify_managers(v_company, 'join_request', 'New employee waiting for approval',
        coalesce(nullif(v_name, ''), 'Someone') || ' signed up. Approve them in Employees.', 'employees');
    end if;
  end if;
  return new;
end;
$$;

-- Same rules as before, now per company.
create or replace function public.guard_member_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_my_role public.user_role;
begin
  if v_uid is null then
    return new;
  end if;
  select role into v_my_role from public.company_members
  where company_id = old.company_id and user_id = v_uid and active;

  if new.role is distinct from old.role and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change roles';
  end if;
  if new.user_id = v_uid and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception 'You cannot change your own role or approval';
  end if;
  if new.user_id = v_uid and new.hourly_rate is distinct from old.hourly_rate
     and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change their own pay rate';
  end if;
  return new;
end;
$$;

create trigger company_members_guard_update
  before update on public.company_members
  for each row execute function public.guard_member_update();

-- Names of active coworkers in my company (for chat and task lists).
create or replace function public.team_directory()
returns table (id uuid, full_name text, role public.user_role)
language sql stable security definer
set search_path = ''
as $$
  select p.id, p.full_name, m.role
  from public.company_members m
  join public.profiles p on p.id = m.user_id
  where m.company_id = public.current_company_id() and m.active and public.is_active_user()
  order by p.full_name;
$$;

-- ---------------------------------------------------------------------
-- 5. Teams (each with its own group chat)
-- ---------------------------------------------------------------------

create table public.teams (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id() references public.companies (id) on delete cascade,
  name        text not null check (char_length(name) between 1 and 60),
  created_at  timestamptz not null default now(),
  unique (company_id, name)
);

create table public.team_members (
  team_id  uuid not null references public.teams (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  primary key (team_id, user_id)
);
create index team_members_user on public.team_members (user_id);

alter table public.conversations add column team_id uuid unique references public.teams (id) on delete cascade;
alter table public.tasks add column team_id uuid references public.teams (id) on delete set null;

create or replace function public.after_team_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.conversations (is_group, name, company_id, team_id, created_by)
    values (true, new.name, new.company_id, new.id, (select auth.uid()));
  elsif new.name is distinct from old.name then
    update public.conversations set name = new.name where team_id = new.id;
  end if;
  return new;
end;
$$;

create trigger teams_after_change
  after insert or update on public.teams
  for each row execute function public.after_team_change();

-- Keep the team chat's members the same as the team's members.
create or replace function public.after_team_member_change()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    insert into public.conversation_members (conversation_id, user_id)
    select c.id, new.user_id from public.conversations c where c.team_id = new.team_id
    on conflict do nothing;
    return new;
  else
    delete from public.conversation_members
    where user_id = old.user_id
      and conversation_id in (select id from public.conversations where team_id = old.team_id);
    return old;
  end if;
end;
$$;

create trigger team_members_after_change
  after insert or delete on public.team_members
  for each row execute function public.after_team_member_change();

-- ---------------------------------------------------------------------
-- 6. Clock, locations and pay — now per company
-- ---------------------------------------------------------------------

create or replace function public.stamp_shift_rate()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.hourly_rate is null then
    select hourly_rate into new.hourly_rate from public.company_members
    where company_id = new.company_id and user_id = new.user_id;
  end if;
  return new;
end;
$$;

create or replace function public.clock_in(
  p_lat double precision,
  p_lng double precision,
  p_accuracy_m real default null,
  p_photo_path text default null
) returns public.time_entries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_company uuid := public.current_company_id();
  v_member  public.company_members;
  v_site    public.job_sites;
  v_entry   public.time_entries;
  v_slack   double precision := least(coalesce(p_accuracy_m, 0), 50);
  v_other   text;
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  select * into v_member from public.company_members where company_id = v_company and user_id = v_uid;
  if v_member.user_id is null or not v_member.active then
    raise exception 'Your account is waiting for manager approval';
  end if;
  select c.name into v_other
  from public.time_entries te join public.companies c on c.id = te.company_id
  where te.user_id = v_uid and te.clock_out_at is null;
  if found then
    raise exception 'You are already clocked in%',
      case when v_other is not null then ' (at ' || v_other || ')' else '' end;
  end if;
  if p_photo_path is not null and split_part(p_photo_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid photo';
  end if;
  if p_photo_path is null
     and coalesce((select require_selfie from public.company_settings where company_id = v_company), false)
     and not v_member.selfie_exempt then
    raise exception 'A selfie is required to clock in';
  end if;

  select s.* into v_site
  from public.job_sites s
  where s.active and s.company_id = v_company
    and public.distance_m(s.lat, s.lng, p_lat, p_lng) <= s.radius_m + v_slack
  order by public.distance_m(s.lat, s.lng, p_lat, p_lng)
  limit 1;

  if v_site.id is null then
    raise exception 'You are not at a job site. Move closer and try again.';
  end if;

  insert into public.time_entries
    (user_id, company_id, job_site_id, clock_in_lat, clock_in_lng, clock_in_accuracy_m, clock_in_photo)
  values (v_uid, v_company, v_site.id, p_lat, p_lng, p_accuracy_m, p_photo_path)
  returning * into v_entry;

  insert into public.location_pings (user_id, time_entry_id, recorded_at, lat, lng, accuracy_m, inside_site)
  values (v_uid, v_entry.id, v_entry.clock_in_at, p_lat, p_lng, p_accuracy_m, true);

  return v_entry;
end;
$$;

-- Face ID check uses the shift's company settings and the person's excuse there.
create or replace function public.require_face_id_for_clock()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or v_uid <> new.user_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and not (old.clock_out_at is null and new.clock_out_at is not null) then
    return new;
  end if;
  if not coalesce((select require_face_id from public.company_settings where company_id = new.company_id), false) then
    return new;
  end if;
  if coalesce((select face_id_exempt from public.company_members
               where company_id = new.company_id and user_id = v_uid), false) then
    return new;
  end if;
  if not public.has_recent_face_id() then
    raise exception 'Confirm with Face ID or fingerprint first, then try again.'
      using hint = 'face_id_required';
  end if;
  return new;
end;
$$;

create or replace function public.manager_clock_out(p_time_entry_id uuid, p_note text default null)
returns public.time_entries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_entry public.time_entries;
  v_name  text;
begin
  if not public.is_manager() then
    raise exception 'Only managers can clock someone out';
  end if;
  select full_name into v_name from public.profiles where id = (select auth.uid());

  update public.time_entries
  set clock_out_at = now(),
      clock_out_reason = 'manager',
      notes = concat_ws(E'\n', notes, 'Clocked out by ' || coalesce(nullif(v_name, ''), 'a manager')
                                      || coalesce(': ' || nullif(trim(p_note), ''), ''))
  where id = p_time_entry_id and clock_out_at is null and company_id = public.current_company_id()
  returning * into v_entry;

  if v_entry.id is null then
    raise exception 'That shift has already ended';
  end if;

  insert into public.notifications (user_id, company_id, kind, title, body, link)
  values (v_entry.user_id, v_entry.company_id, 'clock_out', 'Your manager clocked you out',
          coalesce(nullif(trim(p_note), ''), 'Your shift was ended by a manager.'), 'clock');
  return v_entry;
end;
$$;

create or replace function public.run_auto_clock_out()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  -- 1) Shift too long: end it at the limit.
  for r in
    update public.time_entries te
    set clock_out_at = least(now(), te.clock_in_at + make_interval(secs => s.max_shift_hours::double precision * 3600)),
        clock_out_reason = 'auto_max_hours'
    from public.company_settings s
    where s.company_id = te.company_id
      and s.max_shift_hours is not null
      and te.clock_out_at is null
      and now() - te.clock_in_at > make_interval(secs => s.max_shift_hours::double precision * 3600)
    returning te.user_id, te.company_id, s.max_shift_hours as hours
  loop
    v_count := v_count + 1;
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, r.company_id, 'auto_clock_out', 'You were clocked out automatically',
            format('Your shift reached the %s-hour limit. Tell your manager if this is wrong.', r.hours), 'clock');
    perform public.notify_managers(r.company_id, 'auto_clock_out', 'Auto clock-out: shift limit',
      format('%s reached the %s-hour limit.', (select full_name from public.profiles where id = r.user_id), r.hours),
      'timesheets');
  end loop;

  -- 2) No location for too long: end it at the last moment we knew where they were.
  for r in
    with last_seen as (
      select te.id, te.company_id, max(lp.recorded_at) as seen, te.clock_in_at
      from public.time_entries te
      left join public.location_pings lp on lp.time_entry_id = te.id
      where te.clock_out_at is null
      group by te.id, te.company_id, te.clock_in_at
    )
    update public.time_entries te
    set clock_out_at = greatest(ls.clock_in_at, coalesce(ls.seen, ls.clock_in_at)),
        clock_out_reason = 'auto_location_off'
    from last_seen ls
    join public.company_settings s on s.company_id = ls.company_id
    where te.id = ls.id
      and s.location_timeout_minutes is not null
      and now() - greatest(ls.clock_in_at, coalesce(ls.seen, ls.clock_in_at))
          > make_interval(mins => s.location_timeout_minutes)
    returning te.user_id, te.company_id, s.location_timeout_minutes as mins
  loop
    v_count := v_count + 1;
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, r.company_id, 'auto_clock_out', 'You were clocked out automatically',
            format('No location was received for %s minutes. Keep location on and the page open during your shift.',
                   r.mins), 'clock');
    perform public.notify_managers(r.company_id, 'auto_clock_out', 'Auto clock-out: location off',
      format('%s sent no location for %s minutes.', (select full_name from public.profiles where id = r.user_id),
             r.mins), 'timesheets');
  end loop;

  return v_count;
end;
$$;

create or replace function public.run_fence_clock_out()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    with last_in as (
      select te.id, te.company_id,
             greatest(te.clock_in_at,
                      coalesce(max(lp.recorded_at) filter (where lp.inside_site is not false), te.clock_in_at)) as last_inside
      from public.time_entries te
      left join public.location_pings lp on lp.time_entry_id = te.id
      where te.clock_out_at is null
      group by te.id, te.company_id, te.clock_in_at
    ),
    left_site as (
      select li.id, li.company_id, min(lp.recorded_at) as left_at
      from last_in li
      join public.location_pings lp
        on lp.time_entry_id = li.id and lp.recorded_at > li.last_inside and lp.inside_site = false
      group by li.id, li.company_id
    )
    update public.time_entries te
    set clock_out_at = ls.left_at,
        clock_out_inside = false,
        clock_out_reason = 'auto_left_site'
    from left_site ls
    join public.company_settings s on s.company_id = ls.company_id
    where te.id = ls.id
      and te.clock_out_at is null
      and s.outside_fence_minutes is not null
      and now() - ls.left_at > make_interval(mins => s.outside_fence_minutes)
    returning te.user_id, te.company_id, te.job_site_id, s.outside_fence_minutes as mins
  loop
    v_count := v_count + 1;
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, r.company_id, 'auto_clock_out', 'You were clocked out automatically',
            format('You were outside the job site for more than %s minutes. Your shift ended when you left.', r.mins),
            'clock');
    perform public.notify_managers(r.company_id, 'auto_clock_out', 'Auto clock-out: left the job site',
      format('%s left %s and stayed out for %s minutes.',
             coalesce(nullif((select full_name from public.profiles where id = r.user_id), ''), 'Someone'),
             coalesce((select name from public.job_sites where id = r.job_site_id), 'the job site'),
             r.mins),
      'timesheets');
  end loop;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- 7. Tasks — per company, and assignable to a team
-- ---------------------------------------------------------------------

create or replace function public.is_task_assignee(p_task_id uuid, p_user_id uuid default null)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
    join public.company_members m
      on m.company_id = t.company_id and m.user_id = coalesce(p_user_id, (select auth.uid())) and m.active
    where t.id = p_task_id
      and (t.assign_all
           or exists (select 1 from public.task_assignees a where a.task_id = t.id and a.user_id = m.user_id)
           or (t.team_id is not null
               and exists (select 1 from public.team_members tm where tm.team_id = t.team_id and tm.user_id = m.user_id)))
  );
$$;

create or replace function public.run_task_scheduler()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s  public.company_settings;
  r  record;
begin
  for s in select * from public.company_settings loop
    for r in
      with due as (
        select t.*, t.due_at as due
        from public.tasks t
        where t.company_id = s.company_id and t.active and t.repeat = 'once'
        union all
        select t.*, ((d.day + t.due_time) at time zone s.timezone) as due
        from public.tasks t
        cross join lateral (
          select (now() at time zone s.timezone)::date + i as day from generate_series(-1, 1) as i
        ) d
        where t.company_id = s.company_id and t.active and t.repeat = 'daily'
          and extract(isodow from d.day)::int = any (t.days_of_week)
          and ((d.day + t.due_time) at time zone s.timezone) >= t.created_at - interval '1 minute'
      ),
      window_now as (
        select * from due
        where now() >= due - make_interval(mins => remind_minutes_before)
          and now() <= due + interval '2 hours'
      ),
      targets as (
        select w.id as task_id, m.user_id, w.due
        from window_now w
        join public.company_members m on m.company_id = s.company_id and m.active
        where w.completion = 'each'
          and public.is_task_assignee(w.id, m.user_id)
          and (not w.only_on_shift or exists (
            select 1 from public.time_entries te
            where te.user_id = m.user_id and te.company_id = s.company_id and te.clock_out_at is null))
        union all
        select w.id, null::uuid, w.due
        from window_now w
        where w.completion = 'anyone'
          and (not w.only_on_shift or exists (
            select 1 from public.time_entries te
            where te.company_id = s.company_id and te.clock_out_at is null
              and public.is_task_assignee(w.id, te.user_id)))
      )
      insert into public.task_occurrences (task_id, user_id, due_at)
      select task_id, user_id, due from targets
      on conflict do nothing
      returning task_id, user_id, due_at
    loop
      insert into public.notifications (user_id, company_id, kind, title, body, link)
      select m.user_id, s.company_id, 'task', 'Task: ' || t.title,
             'Due ' || to_char(r.due_at at time zone s.timezone, 'FMHH12:MI AM') || '. Open Tasks to respond.',
             'tasks'
      from public.tasks t
      join public.company_members m on m.company_id = s.company_id and m.active
      where t.id = r.task_id
        and (m.user_id = r.user_id
             or (r.user_id is null and public.is_task_assignee(t.id, m.user_id)
                 and (not t.only_on_shift or exists (
                   select 1 from public.time_entries te
                   where te.user_id = m.user_id and te.company_id = s.company_id and te.clock_out_at is null))));
    end loop;

    for r in
      update public.task_occurrences o
      set overdue_notified_at = now()
      where o.company_id = s.company_id
        and o.completed_at is null
        and o.overdue_notified_at is null
        and o.due_at < now() - make_interval(mins => s.task_overdue_minutes)
        and o.due_at > now() - interval '1 day'
      returning o.task_id, o.user_id, o.due_at
    loop
      perform public.notify_managers(
        s.company_id,
        'task_overdue',
        'Overdue: ' || (select title from public.tasks where id = r.task_id),
        coalesce((select full_name from public.profiles where id = r.user_id), 'Nobody on the team')
          || ' has not done it. It was due ' || to_char(r.due_at at time zone s.timezone, 'FMHH12:MI AM') || '.',
        'tasks');
    end loop;
  end loop;
end;
$$;

create or replace function public.complete_task(
  p_occurrence_id uuid,
  p_number numeric default null,
  p_text text default null,
  p_photo_path text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m real default null
) returns public.task_occurrences
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_occ  public.task_occurrences;
  v_task public.tasks;
  v_out  boolean := false;
  v_name text;
begin
  select * into v_occ from public.task_occurrences where id = p_occurrence_id for update;
  if v_occ.id is null then
    raise exception 'Task not found';
  end if;
  if v_occ.completed_at is not null then
    raise exception 'This task was already done';
  end if;
  select * into v_task from public.tasks where id = v_occ.task_id;

  if not public.is_active_user()
     or v_task.company_id is distinct from public.current_company_id()
     or not (v_occ.user_id = v_uid or (v_occ.user_id is null and public.is_task_assignee(v_task.id, v_uid))) then
    raise exception 'This task is not assigned to you';
  end if;

  if v_task.response_type = 'photo' or v_task.require_photo then
    if p_photo_path is null or split_part(p_photo_path, '/', 1) <> v_uid::text then
      raise exception 'Take a photo';
    end if;
  else
    p_photo_path := null;
  end if;

  if v_task.response_type = 'number' then
    if p_number is null then
      raise exception 'Enter a number';
    end if;
    v_out := (v_task.number_min is not null and p_number < v_task.number_min)
          or (v_task.number_max is not null and p_number > v_task.number_max);
  elsif v_task.response_type = 'text' then
    if nullif(trim(p_text), '') is null then
      raise exception 'Type an answer';
    end if;
  end if;

  update public.task_occurrences
  set completed_at = now(),
      completed_by = v_uid,
      response_number = case when v_task.response_type = 'number' then p_number end,
      response_text = case when v_task.response_type = 'text' then nullif(trim(p_text), '') end,
      response_photo = p_photo_path,
      response_lat = p_lat,
      response_lng = p_lng,
      response_accuracy_m = p_accuracy_m,
      out_of_range = v_out
  where id = v_occ.id
  returning * into v_occ;

  if v_out then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(
      v_task.company_id,
      'task_out_of_range',
      'Out of range: ' || v_task.title,
      format('%s recorded %s%s (allowed %s to %s%s).',
             coalesce(nullif(v_name, ''), 'Someone'), p_number, coalesce(' ' || v_task.unit, ''),
             coalesce(v_task.number_min::text, 'any'), coalesce(v_task.number_max::text, 'any'),
             coalesce(' ' || v_task.unit, '')),
      'tasks');
  end if;

  return v_occ;
end;
$$;

-- ---------------------------------------------------------------------
-- 8. Chat and updates — per company
-- ---------------------------------------------------------------------

create or replace function public.start_direct_chat(p_other_user uuid)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me      uuid := (select auth.uid());
  v_company uuid := public.current_company_id();
  v_key     text;
  v_id      uuid;
begin
  if not public.is_active_user() then
    raise exception 'Your account is not active';
  end if;
  if p_other_user = v_me then
    raise exception 'You cannot start a chat with yourself';
  end if;
  if not exists (select 1 from public.company_members
                 where company_id = v_company and user_id = p_other_user and active) then
    raise exception 'That person is not an active team member';
  end if;

  v_key := v_company::text || ':' || least(v_me::text, p_other_user::text) || ':' || greatest(v_me::text, p_other_user::text);

  insert into public.conversations (is_group, direct_key, created_by, company_id)
  values (false, v_key, v_me, v_company)
  on conflict (direct_key) do nothing;

  select id into v_id from public.conversations where direct_key = v_key;

  insert into public.conversation_members (conversation_id, user_id)
  values (v_id, v_me), (v_id, p_other_user)
  on conflict do nothing;

  return v_id;
end;
$$;

create or replace function public.create_group_chat(p_name text, p_member_ids uuid[])
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_me      uuid := (select auth.uid());
  v_company uuid := public.current_company_id();
  v_id      uuid;
begin
  if not public.is_manager() then
    raise exception 'Only managers can create group chats';
  end if;

  insert into public.conversations (is_group, name, created_by, company_id)
  values (true, trim(p_name), v_me, v_company)
  returning id into v_id;

  insert into public.conversation_members (conversation_id, user_id)
  select v_id, m.user_id from public.company_members m
  where m.company_id = v_company and m.active and (m.user_id = v_me or m.user_id = any (p_member_ids))
  on conflict do nothing;

  return v_id;
end;
$$;

create or replace function public.add_group_members(p_conversation_id uuid, p_member_ids uuid[])
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_company uuid := public.current_company_id();
begin
  if not public.is_manager() then
    raise exception 'Only managers can add people to group chats';
  end if;
  if not exists (select 1 from public.conversations
                 where id = p_conversation_id and is_group and company_id = v_company and team_id is null) then
    raise exception 'Group chat not found (team chats follow the team''s members)';
  end if;
  insert into public.conversation_members (conversation_id, user_id)
  select p_conversation_id, m.user_id from public.company_members m
  where m.company_id = v_company and m.active and m.user_id = any (p_member_ids)
  on conflict do nothing;
end;
$$;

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
  where c.company_id = public.current_company_id()
  order by c.last_message_at desc;
$$;

create or replace function public.my_unread_counts()
returns table (updates integer, chats integer)
language sql stable security definer
set search_path = ''
as $$
  select
    (select count(*)::int from public.posts po
      where public.is_active_user()
        and po.company_id = public.current_company_id()
        and po.created_at >= (select created_at from public.company_members
                              where company_id = po.company_id and user_id = (select auth.uid()))
        and po.author_id is distinct from (select auth.uid())
        and not exists (select 1 from public.post_reads r where r.post_id = po.id and r.user_id = (select auth.uid()))),
    (select count(*)::int from public.messages m
      join public.conversations c on c.id = m.conversation_id and c.company_id = public.current_company_id()
      join public.conversation_members me
        on me.conversation_id = m.conversation_id and me.user_id = (select auth.uid())
      where m.created_at > me.last_read_at and m.sender_id is distinct from me.user_id);
$$;

create or replace function public.mark_notifications_read(p_ids bigint[] default null)
returns void
language sql security definer
set search_path = ''
as $$
  update public.notifications
  set read_at = now()
  where user_id = (select auth.uid())
    and read_at is null
    and (company_id is null or company_id = public.current_company_id())
    and (p_ids is null or id = any (p_ids));
$$;

-- ---------------------------------------------------------------------
-- 9. P&L API — each key belongs to one company
-- ---------------------------------------------------------------------

create or replace function public.api_company()
returns uuid
language sql security definer
set search_path = ''
as $$
  select company_id from public.api_keys where id = public.api_authenticate();
$$;
revoke execute on function public.api_company() from public, anon, authenticated;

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
declare
  v_company uuid;
begin
  v_company := public.api_company();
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
              * coalesce(te.hourly_rate, m.hourly_rate, 0)), 2)
  from public.time_entries te
  left join public.company_members m on m.company_id = te.company_id and m.user_id = te.user_id
  left join public.job_sites s on s.id = te.job_site_id
  where te.company_id = v_company
    and te.clock_out_at is not null
    and (te.clock_in_at at time zone p_timezone)::date between p_from and p_to
  group by 1, 2, 3
  order by 1, 3;
end;
$$;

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
declare
  v_company uuid;
begin
  v_company := public.api_company();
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
    coalesce(te.hourly_rate, m.hourly_rate),
    round(extract(epoch from te.clock_out_at - te.clock_in_at) / 3600
          * coalesce(te.hourly_rate, m.hourly_rate, 0), 2),
    te.clock_out_inside
  from public.time_entries te
  join public.profiles p on p.id = te.user_id
  left join public.company_members m on m.company_id = te.company_id and m.user_id = te.user_id
  left join public.job_sites s on s.id = te.job_site_id
  where te.company_id = v_company
    and (te.clock_in_at at time zone p_timezone)::date between p_from and p_to
  order by te.clock_in_at;
end;
$$;

-- ---------------------------------------------------------------------
-- 10. Row-level security: only the company you're working in
-- ---------------------------------------------------------------------

alter table public.companies       enable row level security;
alter table public.company_members enable row level security;
alter table public.teams           enable row level security;
alter table public.team_members    enable row level security;

create policy "Members see their companies" on public.companies
  for select to authenticated using ((select public.is_company_member(id)));
create policy "Admins rename their company" on public.companies
  for update to authenticated
  using (id = (select public.current_company_id()) and (select public.is_admin()))
  with check (id = (select public.current_company_id()) and (select public.is_admin()));

create policy "See own memberships or managers see the company" on public.company_members
  for select to authenticated
  using (user_id = (select auth.uid())
         or (company_id = (select public.current_company_id()) and (select public.is_manager())));
create policy "Managers update members" on public.company_members
  for update to authenticated
  using (company_id = (select public.current_company_id()) and (select public.is_manager()))
  with check (company_id = (select public.current_company_id()) and (select public.is_manager()));

create policy "Active users see teams" on public.teams
  for select to authenticated
  using (company_id = (select public.current_company_id()) and (select public.is_active_user()));
create policy "Managers add teams" on public.teams
  for insert to authenticated
  with check (company_id = (select public.current_company_id()) and (select public.is_manager()));
create policy "Managers rename teams" on public.teams
  for update to authenticated
  using (company_id = (select public.current_company_id()) and (select public.is_manager()))
  with check (company_id = (select public.current_company_id()) and (select public.is_manager()));
create policy "Managers delete teams" on public.teams
  for delete to authenticated
  using (company_id = (select public.current_company_id()) and (select public.is_manager()));

create policy "Active users see team members" on public.team_members
  for select to authenticated
  using (exists (select 1 from public.teams t where t.id = team_id));
create policy "Managers add team members" on public.team_members
  for insert to authenticated
  with check ((select public.is_manager())
              and exists (select 1 from public.teams t where t.id = team_id)
              and (select public.in_current_company(user_id)));
create policy "Managers remove team members" on public.team_members
  for delete to authenticated
  using ((select public.is_manager()) and exists (select 1 from public.teams t where t.id = team_id));

-- Extra rule on top of the existing ones: rows must belong to the current company.
do $$
declare t text;
begin
  foreach t in array array[
    'job_sites', 'time_entries', 'location_pings', 'posts', 'conversations',
    'api_keys', 'tasks', 'task_occurrences', 'company_settings'
  ] loop
    execute format(
      'create policy "Current company only" on public.%I as restrictive for all to authenticated
         using (company_id = (select public.current_company_id()))
         with check (company_id = (select public.current_company_id()))', t);
  end loop;
end;
$$;

create policy "Current company only" on public.notifications
  as restrictive for all to authenticated
  using (company_id is null or company_id = (select public.current_company_id()));

create policy "Current company only" on public.profiles
  as restrictive for all to authenticated
  using (id = (select auth.uid()) or (select public.in_current_company(id)))
  with check (id = (select auth.uid()) or (select public.in_current_company(id)));

create policy "Current company only" on public.task_assignees
  as restrictive for all to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id))
  with check (exists (select 1 from public.tasks t where t.id = task_id));

create policy "Current company only" on public.post_reads
  as restrictive for all to authenticated
  using (exists (select 1 from public.posts p where p.id = post_id));

-- ---------------------------------------------------------------------
-- 11. Permissions and live updates
-- ---------------------------------------------------------------------

grant select (id, name, created_at) on public.companies to authenticated;
grant update (name) on public.companies to authenticated;
grant select on public.company_members to authenticated;
grant update (role, active, hourly_rate, face_id_exempt, selfie_exempt) on public.company_members to authenticated;
grant select, insert, update, delete on public.teams to authenticated;
grant select, insert, delete on public.team_members to authenticated;
revoke all on public.companies, public.company_members, public.teams, public.team_members from anon;

revoke execute on function public.notify_managers(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.set_company_from_parent() from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.current_company_id()',
    'public.in_current_company(uuid)',
    'public.is_company_member(uuid)',
    'public.my_companies()',
    'public.switch_company(uuid)',
    'public.create_company(text)',
    'public.join_company(text)',
    'public.reset_join_code()'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

alter publication supabase_realtime add table
  public.company_members,
  public.teams,
  public.team_members;

commit;
