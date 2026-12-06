-- =====================================================================
-- Selfies at clock-in/out, auto clock-out, manager clock-out,
-- notifications, and task lists with reminders.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

create extension if not exists pg_cron with schema pg_catalog;

-- ---------------------------------------------------------------------
-- Company settings (one row)
-- ---------------------------------------------------------------------

create table public.company_settings (
  id                        integer primary key default 1 check (id = 1),
  timezone                  text not null default 'America/New_York',
  require_selfie            boolean not null default true,
  -- End any shift after this many hours (null = never).
  max_shift_hours           numeric(4, 1) default 12 check (max_shift_hours between 1 and 24),
  -- End a shift when no location arrives for this many minutes (null = never).
  location_timeout_minutes  integer default 45 check (location_timeout_minutes between 10 and 600),
  -- Tell managers when a task is this many minutes overdue.
  task_overdue_minutes      integer not null default 30 check (task_overdue_minutes between 5 and 1440),
  updated_at                timestamptz not null default now()
);
insert into public.company_settings (id) values (1) on conflict do nothing;

alter table public.company_settings enable row level security;
create policy "Active users read settings" on public.company_settings
  for select to authenticated using ((select public.is_active_user()));
create policy "Admins change settings" on public.company_settings
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
grant select on public.company_settings to authenticated;
grant update (timezone, require_selfie, max_shift_hours, location_timeout_minutes, task_overdue_minutes, updated_at)
  on public.company_settings to authenticated;

-- ---------------------------------------------------------------------
-- Notifications (in-app now; phone push can be added on top later)
-- ---------------------------------------------------------------------

create table public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null,
  title       text not null,
  body        text,
  link        text, -- which tab to open, e.g. 'tasks'
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_user_time on public.notifications (user_id, created_at desc);

alter table public.notifications enable row level security;
create policy "See own notifications" on public.notifications
  for select to authenticated using (user_id = (select auth.uid()));
grant select on public.notifications to authenticated;

create or replace function public.mark_notifications_read(p_ids bigint[] default null)
returns void
language sql security definer
set search_path = ''
as $$
  update public.notifications
  set read_at = now()
  where user_id = (select auth.uid())
    and read_at is null
    and (p_ids is null or id = any (p_ids));
$$;

create or replace function public.notify_managers(p_kind text, p_title text, p_body text, p_link text)
returns void
language sql security definer
set search_path = ''
as $$
  insert into public.notifications (user_id, kind, title, body, link)
  select id, p_kind, p_title, p_body, p_link
  from public.profiles
  where active and role in ('admin', 'manager');
$$;

-- ---------------------------------------------------------------------
-- Selfie photos (private storage; employees upload into their own folder)
-- ---------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('shift-photos', 'shift-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy "Upload photos into own folder" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'shift-photos'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

create policy "See own photos or managers see all" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'shift-photos'
    and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_manager()))
  );

alter table public.time_entries
  add column clock_in_photo   text,
  add column clock_out_photo  text,
  add column clock_out_reason text check (clock_out_reason in ('employee', 'manager', 'auto_max_hours', 'auto_location_off'));

-- ---------------------------------------------------------------------
-- Clock in / out (replaced: now take a selfie path and record the reason)
-- ---------------------------------------------------------------------

drop function public.clock_in(double precision, double precision, real);
drop function public.clock_out(double precision, double precision);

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
  v_uid   uuid := (select auth.uid());
  v_site  public.job_sites;
  v_entry public.time_entries;
  v_slack double precision := least(coalesce(p_accuracy_m, 0), 50);
begin
  if v_uid is null then
    raise exception 'Not signed in';
  end if;
  if not exists (select 1 from public.profiles where id = v_uid and active) then
    raise exception 'Your account is waiting for manager approval';
  end if;
  if exists (select 1 from public.time_entries where user_id = v_uid and clock_out_at is null) then
    raise exception 'You are already clocked in';
  end if;
  if p_photo_path is not null and split_part(p_photo_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid photo';
  end if;
  if p_photo_path is null and (select require_selfie from public.company_settings where id = 1) then
    raise exception 'A selfie is required to clock in';
  end if;

  select s.* into v_site
  from public.job_sites s
  where s.active
    and public.distance_m(s.lat, s.lng, p_lat, p_lng) <= s.radius_m + v_slack
  order by public.distance_m(s.lat, s.lng, p_lat, p_lng)
  limit 1;

  if v_site.id is null then
    raise exception 'You are not at a job site. Move closer and try again.';
  end if;

  insert into public.time_entries (user_id, job_site_id, clock_in_lat, clock_in_lng, clock_in_accuracy_m, clock_in_photo)
  values (v_uid, v_site.id, p_lat, p_lng, p_accuracy_m, p_photo_path)
  returning * into v_entry;

  insert into public.location_pings (user_id, time_entry_id, recorded_at, lat, lng, accuracy_m, inside_site)
  values (v_uid, v_entry.id, v_entry.clock_in_at, p_lat, p_lng, p_accuracy_m, true);

  return v_entry;
end;
$$;

create or replace function public.clock_out(
  p_lat double precision default null,
  p_lng double precision default null,
  p_photo_path text default null
) returns public.time_entries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_entry  public.time_entries;
  v_site   public.job_sites;
  v_inside boolean;
begin
  select * into v_entry from public.time_entries
  where user_id = v_uid and clock_out_at is null;

  if v_entry.id is null then
    raise exception 'You are not clocked in';
  end if;
  if p_photo_path is not null and split_part(p_photo_path, '/', 1) <> v_uid::text then
    raise exception 'Invalid photo';
  end if;

  select * into v_site from public.job_sites where id = v_entry.job_site_id;
  if p_lat is not null and p_lng is not null and v_site.id is not null then
    v_inside := public.distance_m(v_site.lat, v_site.lng, p_lat, p_lng) <= v_site.radius_m + 50;
  end if;

  update public.time_entries
  set clock_out_at = now(),
      clock_out_lat = p_lat,
      clock_out_lng = p_lng,
      clock_out_inside = v_inside,
      clock_out_photo = p_photo_path,
      clock_out_reason = 'employee'
  where id = v_entry.id
  returning * into v_entry;

  return v_entry;
end;
$$;

-- A manager ends someone's shift now (e.g. they forgot), with an optional note.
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
  where id = p_time_entry_id and clock_out_at is null
  returning * into v_entry;

  if v_entry.id is null then
    raise exception 'That shift has already ended';
  end if;

  insert into public.notifications (user_id, kind, title, body, link)
  values (v_entry.user_id, 'clock_out', 'Your manager clocked you out',
          coalesce(nullif(trim(p_note), ''), 'Your shift was ended by a manager.'), 'clock');
  return v_entry;
end;
$$;

-- ---------------------------------------------------------------------
-- Auto clock-out (runs every 5 minutes)
-- ---------------------------------------------------------------------

create or replace function public.run_auto_clock_out()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  s       public.company_settings;
  r       record;
  v_count integer := 0;
begin
  select * into s from public.company_settings where id = 1;

  -- 1) Shift too long: end it at the limit.
  if s.max_shift_hours is not null then
    for r in
      update public.time_entries te
      set clock_out_at = least(now(), te.clock_in_at + make_interval(secs => s.max_shift_hours::double precision * 3600)),
          clock_out_reason = 'auto_max_hours'
      where te.clock_out_at is null
        and now() - te.clock_in_at > make_interval(secs => s.max_shift_hours::double precision * 3600)
      returning te.user_id
    loop
      v_count := v_count + 1;
      insert into public.notifications (user_id, kind, title, body, link)
      values (r.user_id, 'auto_clock_out', 'You were clocked out automatically',
              format('Your shift reached the %s-hour limit. Tell your manager if this is wrong.', s.max_shift_hours), 'clock');
      perform public.notify_managers('auto_clock_out', 'Auto clock-out: shift limit',
        format('%s reached the %s-hour limit.', (select full_name from public.profiles where id = r.user_id), s.max_shift_hours), 'timesheets');
    end loop;
  end if;

  -- 2) No location for too long: end it at the last moment we knew where they were.
  if s.location_timeout_minutes is not null then
    for r in
      with last_seen as (
        select te.id, max(lp.recorded_at) as seen, te.clock_in_at
        from public.time_entries te
        left join public.location_pings lp on lp.time_entry_id = te.id
        where te.clock_out_at is null
        group by te.id, te.clock_in_at
      )
      update public.time_entries te
      set clock_out_at = greatest(ls.clock_in_at, coalesce(ls.seen, ls.clock_in_at)),
          clock_out_reason = 'auto_location_off'
      from last_seen ls
      where te.id = ls.id
        and now() - greatest(ls.clock_in_at, coalesce(ls.seen, ls.clock_in_at))
            > make_interval(mins => s.location_timeout_minutes)
      returning te.user_id
    loop
      v_count := v_count + 1;
      insert into public.notifications (user_id, kind, title, body, link)
      values (r.user_id, 'auto_clock_out', 'You were clocked out automatically',
              format('No location was received for %s minutes. Keep location on and the page open during your shift.',
                     s.location_timeout_minutes), 'clock');
      perform public.notify_managers('auto_clock_out', 'Auto clock-out: location off',
        format('%s sent no location for %s minutes.', (select full_name from public.profiles where id = r.user_id),
               s.location_timeout_minutes), 'timesheets');
    end loop;
  end if;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- Tasks (checklists, temperature checks, photo proof...)
-- ---------------------------------------------------------------------

create type public.task_response as enum ('check', 'number', 'photo', 'text');

create table public.tasks (
  id                     uuid primary key default gen_random_uuid(),
  title                  text not null check (char_length(title) between 1 and 200),
  instructions           text not null default '' check (char_length(instructions) <= 4000),
  response_type          public.task_response not null default 'check',
  number_min             numeric,
  number_max             numeric,
  unit                   text check (char_length(unit) <= 20),
  assign_all             boolean not null default false,
  -- 'each' = every assigned person does it; 'anyone' = one person does it for the team.
  completion             text not null default 'each' check (completion in ('each', 'anyone')),
  -- Only people who are clocked in get it.
  only_on_shift          boolean not null default true,
  repeat                 text not null default 'once' check (repeat in ('once', 'daily')),
  due_at                 timestamptz,       -- for one-time tasks
  due_time               time,              -- for daily tasks (company time zone)
  days_of_week           integer[] not null default '{1,2,3,4,5,6,7}', -- 1 = Monday ... 7 = Sunday
  remind_minutes_before  integer not null default 0 check (remind_minutes_before between 0 and 1440),
  active                 boolean not null default true,
  created_by             uuid references public.profiles (id) on delete set null,
  created_at             timestamptz not null default now(),
  check ((repeat = 'once' and due_at is not null) or (repeat = 'daily' and due_time is not null)),
  check (number_min is null or number_max is null or number_min <= number_max)
);

create table public.task_assignees (
  task_id  uuid not null references public.tasks (id) on delete cascade,
  user_id  uuid not null references public.profiles (id) on delete cascade,
  primary key (task_id, user_id)
);
create index task_assignees_user on public.task_assignees (user_id);

-- One row per time a task is due (per person, or shared when completion = 'anyone').
create table public.task_occurrences (
  id                   uuid primary key default gen_random_uuid(),
  task_id              uuid not null references public.tasks (id) on delete cascade,
  user_id              uuid references public.profiles (id) on delete cascade, -- null = anyone assigned
  due_at               timestamptz not null,
  completed_at         timestamptz,
  completed_by         uuid references public.profiles (id) on delete set null,
  response_number      numeric,
  response_text        text check (char_length(response_text) <= 4000),
  response_photo       text,
  out_of_range         boolean,
  overdue_notified_at  timestamptz,
  created_at           timestamptz not null default now()
);
create unique index task_occurrences_unique
  on public.task_occurrences (task_id, coalesce(user_id, '00000000-0000-0000-0000-000000000000'::uuid), due_at);
create index task_occurrences_user_due on public.task_occurrences (user_id, due_at desc);
create index task_occurrences_due on public.task_occurrences (due_at desc);

create or replace function public.is_task_assignee(p_task_id uuid, p_user_id uuid default null)
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.tasks t
    where t.id = p_task_id
      and (t.assign_all
           or exists (select 1 from public.task_assignees a
                      where a.task_id = t.id and a.user_id = coalesce(p_user_id, (select auth.uid()))))
  );
$$;

alter table public.tasks enable row level security;
alter table public.task_assignees enable row level security;
alter table public.task_occurrences enable row level security;

create policy "Active users see tasks" on public.tasks
  for select to authenticated using ((select public.is_active_user()));
create policy "Managers add tasks" on public.tasks
  for insert to authenticated with check ((select public.is_manager()));
create policy "Managers edit tasks" on public.tasks
  for update to authenticated using ((select public.is_manager())) with check ((select public.is_manager()));
create policy "Managers delete tasks" on public.tasks
  for delete to authenticated using ((select public.is_manager()));

create policy "Active users see assignments" on public.task_assignees
  for select to authenticated using ((select public.is_active_user()));
create policy "Managers assign" on public.task_assignees
  for insert to authenticated with check ((select public.is_manager()));
create policy "Managers unassign" on public.task_assignees
  for delete to authenticated using ((select public.is_manager()));

create policy "See own task items or managers see all" on public.task_occurrences
  for select to authenticated
  using (
    user_id = (select auth.uid())
    or (user_id is null and (select public.is_task_assignee(task_id)))
    or (select public.is_manager())
  );

grant select, insert, update, delete on public.tasks to authenticated;
grant select, insert, delete on public.task_assignees to authenticated;
grant select on public.task_occurrences to authenticated;

-- Creates due task items and sends reminders. Runs every minute.
-- A task item appears at its reminder time (due time minus "remind before"),
-- and up to 2 hours after it is due for people who clock in late.
create or replace function public.run_task_scheduler()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  s  public.company_settings;
  r  record;
begin
  select * into s from public.company_settings where id = 1;

  for r in
    with due as (
      select t.*, t.due_at as due
      from public.tasks t
      where t.active and t.repeat = 'once'
      union all
      select t.*, ((d.day + t.due_time) at time zone s.timezone) as due
      from public.tasks t
      cross join lateral (
        select (now() at time zone s.timezone)::date + i as day from generate_series(-1, 1) as i
      ) d
      where t.active and t.repeat = 'daily'
        and extract(isodow from d.day)::int = any (t.days_of_week)
        and ((d.day + t.due_time) at time zone s.timezone) >= t.created_at - interval '1 minute'
    ),
    window_now as (
      select * from due
      where now() >= due - make_interval(mins => remind_minutes_before)
        and now() <= due + interval '2 hours'
    ),
    targets as (
      -- Every assigned person (optionally only those on the clock).
      select w.id as task_id, p.id as user_id, w.due
      from window_now w
      join public.profiles p on p.active
      where w.completion = 'each'
        and public.is_task_assignee(w.id, p.id)
        and (not w.only_on_shift or exists (
          select 1 from public.time_entries te where te.user_id = p.id and te.clock_out_at is null))
      union all
      -- One shared item for the team.
      select w.id, null::uuid, w.due
      from window_now w
      where w.completion = 'anyone'
        and (not w.only_on_shift or exists (
          select 1 from public.time_entries te
          join public.profiles p on p.id = te.user_id and p.active
          where te.clock_out_at is null and public.is_task_assignee(w.id, p.id)))
    )
    insert into public.task_occurrences (task_id, user_id, due_at)
    select task_id, user_id, due from targets
    on conflict do nothing
    returning task_id, user_id, due_at
  loop
    -- Remind whoever should do it.
    insert into public.notifications (user_id, kind, title, body, link)
    select p.id, 'task', 'Task: ' || t.title,
           'Due ' || to_char(r.due_at at time zone s.timezone, 'FMHH12:MI AM') || '. Open Tasks to respond.',
           'tasks'
    from public.tasks t
    join public.profiles p on p.active
    where t.id = r.task_id
      and (p.id = r.user_id
           or (r.user_id is null and public.is_task_assignee(t.id, p.id)
               and (not t.only_on_shift or exists (
                 select 1 from public.time_entries te where te.user_id = p.id and te.clock_out_at is null))));
  end loop;

  -- Tell managers about overdue items (once each).
  for r in
    update public.task_occurrences o
    set overdue_notified_at = now()
    where o.completed_at is null
      and o.overdue_notified_at is null
      and o.due_at < now() - make_interval(mins => s.task_overdue_minutes)
      and o.due_at > now() - interval '1 day'
    returning o.task_id, o.user_id, o.due_at
  loop
    perform public.notify_managers(
      'task_overdue',
      'Overdue: ' || (select title from public.tasks where id = r.task_id),
      coalesce((select full_name from public.profiles where id = r.user_id), 'Nobody on the team')
        || ' has not done it. It was due ' || to_char(r.due_at at time zone s.timezone, 'FMHH12:MI AM') || '.',
      'tasks');
  end loop;
end;
$$;

-- Employee completes a task item.
create or replace function public.complete_task(
  p_occurrence_id uuid,
  p_number numeric default null,
  p_text text default null,
  p_photo_path text default null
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
     or not (v_occ.user_id = v_uid or (v_occ.user_id is null and public.is_task_assignee(v_task.id, v_uid))) then
    raise exception 'This task is not assigned to you';
  end if;

  if v_task.response_type = 'number' then
    if p_number is null then
      raise exception 'Enter a number';
    end if;
    v_out := (v_task.number_min is not null and p_number < v_task.number_min)
          or (v_task.number_max is not null and p_number > v_task.number_max);
  elsif v_task.response_type = 'photo' then
    if p_photo_path is null or split_part(p_photo_path, '/', 1) <> v_uid::text then
      raise exception 'Take a photo';
    end if;
  elsif v_task.response_type = 'text' then
    if nullif(trim(p_text), '') is null then
      raise exception 'Type an answer';
    end if;
  end if;

  update public.task_occurrences
  set completed_at = now(),
      completed_by = v_uid,
      response_number = p_number,
      response_text = nullif(trim(p_text), ''),
      response_photo = p_photo_path,
      out_of_range = v_out
  where id = v_occ.id
  returning * into v_occ;

  if v_out then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(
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
-- Permissions for the new functions
-- ---------------------------------------------------------------------

revoke execute on function public.run_auto_clock_out() from public, anon, authenticated;
revoke execute on function public.run_task_scheduler() from public, anon, authenticated;
revoke execute on function public.notify_managers(text, text, text, text) from public, anon, authenticated;

do $$
declare f text;
begin
  foreach f in array array[
    'public.clock_in(double precision, double precision, real, text)',
    'public.clock_out(double precision, double precision, text)',
    'public.manager_clock_out(uuid, text)',
    'public.mark_notifications_read(bigint[])',
    'public.is_task_assignee(uuid, uuid)',
    'public.complete_task(uuid, numeric, text, text)'
  ] loop
    execute format('revoke execute on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end;
$$;

-- ---------------------------------------------------------------------
-- Live updates + scheduled jobs
-- ---------------------------------------------------------------------

alter publication supabase_realtime add table
  public.notifications,
  public.tasks,
  public.task_occurrences,
  public.company_settings;

select cron.schedule('team-clock-auto-clock-out', '*/5 * * * *', $$select public.run_auto_clock_out()$$);
select cron.schedule('team-clock-tasks', '* * * * *', $$select public.run_task_scheduler()$$);
