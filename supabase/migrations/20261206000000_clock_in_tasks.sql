-- Tasks that start the moment someone clocks in (e.g. morning fridge/freezer
-- temperature checks). Each person gets their own copy at clock-in, due a set
-- number of minutes later. Overdue alerts work as for other tasks (by due time).

-- 1. New kind of task: repeat = 'clock_in', with "done within N minutes".
alter table public.tasks
  add column if not exists due_minutes integer not null default 30
    check (due_minutes between 1 and 720);

do $$
declare c record;
begin
  -- Replace the old checks that only knew 'once' and 'daily'.
  for c in
    select conname from pg_constraint
    where conrelid = 'public.tasks'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%repeat%'
  loop
    execute format('alter table public.tasks drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.tasks
  add constraint tasks_repeat_kind check (repeat in ('once', 'daily', 'clock_in')),
  add constraint tasks_repeat_when check (
    (repeat = 'once' and due_at is not null)
    or (repeat = 'daily' and due_time is not null)
    or repeat = 'clock_in'
  );


-- 2. At clock-in, hand out that company's clock-in tasks to the person.
create or replace function public.start_clock_in_tasks()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_tz  text;
  r     record;
begin
  select coalesce(timezone, 'America/New_York') into v_tz
  from public.company_settings where company_id = new.company_id;

  for r in
    insert into public.task_occurrences (task_id, user_id, due_at)
    select t.id, new.user_id, new.clock_in_at + make_interval(mins => t.due_minutes)
    from public.tasks t
    where t.company_id = new.company_id
      and t.active
      and t.repeat = 'clock_in'
      and extract(isodow from (new.clock_in_at at time zone coalesce(v_tz, 'America/New_York')))::int = any (t.days_of_week)
      and public.is_task_assignee(t.id, new.user_id)
    on conflict do nothing
    returning task_id
  loop
    null;
  end loop;

  -- One notification for the whole list, not one per task.
  if found then
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    select new.user_id, new.company_id, 'task', 'Start-of-shift tasks',
           count(*) || ' to do now. Open Tasks to fill them in.', 'tasks'
    from public.task_occurrences o
    where o.user_id = new.user_id and o.company_id = new.company_id
      and o.completed_at is null and o.due_at > new.clock_in_at
      and exists (select 1 from public.tasks t where t.id = o.task_id and t.repeat = 'clock_in')
    having count(*) > 0;
  end if;
  return new;
end;
$$;

revoke execute on function public.start_clock_in_tasks() from public, anon, authenticated;

drop trigger if exists time_entries_start_clock_in_tasks on public.time_entries;
create trigger time_entries_start_clock_in_tasks
  after insert on public.time_entries
  for each row execute function public.start_clock_in_tasks();

-- 3. Late clock-in alert: someone scheduled to start (published shift) who
--    hasn't clocked in this many minutes after the start. Empty = off.
alter table public.company_settings
  add column if not exists late_clock_in_minutes integer default 30
    check (late_clock_in_minutes is null or late_clock_in_minutes between 5 and 240);
grant update (late_clock_in_minutes) on public.company_settings to authenticated;

alter table public.shifts add column if not exists late_notified_at timestamptz;

create or replace function public.run_late_clock_in_watch()
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  r record;
begin
  for r in
    update public.shifts sh
    set late_notified_at = now()
    from public.company_settings s
    where s.company_id = sh.company_id
      and s.late_clock_in_minutes is not null
      and sh.user_id is not null
      and sh.published_at is not null
      and sh.late_notified_at is null
      and now() >= sh.starts_at + make_interval(mins => s.late_clock_in_minutes)
      and now() < sh.ends_at
      and sh.starts_at > now() - interval '1 day'
      -- Not clocked in for this shift (from 3 hours before its start).
      and not exists (
        select 1 from public.time_entries te
        where te.user_id = sh.user_id and te.company_id = sh.company_id
          and te.clock_in_at >= sh.starts_at - interval '3 hours'
          and te.clock_in_at < sh.ends_at)
      and exists (
        select 1 from public.company_members m
        where m.company_id = sh.company_id and m.user_id = sh.user_id and m.active)
    returning sh.company_id, sh.user_id, sh.starts_at, s.timezone
  loop
    perform public.notify_managers(
      r.company_id,
      'late_clock_in',
      'Not clocked in: ' || coalesce((select full_name from public.profiles where id = r.user_id), 'Someone'),
      'Scheduled to start at ' || to_char(r.starts_at at time zone coalesce(r.timezone, 'America/New_York'), 'FMHH12:MI AM')
        || ' and has not clocked in yet.',
      'live');
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, r.company_id, 'late_clock_in', 'You haven''t clocked in',
            'Your shift started at ' || to_char(r.starts_at at time zone coalesce(r.timezone, 'America/New_York'), 'FMHH12:MI AM')
              || '. Clock in now, or tell your manager.',
            'clock');
  end loop;
end;
$$;
revoke execute on function public.run_late_clock_in_watch() from public, anon, authenticated;

select cron.unschedule('team-clock-late-clock-in')
where exists (select 1 from cron.job where jobname = 'team-clock-late-clock-in');
select cron.schedule('team-clock-late-clock-in', '* * * * *', $$select public.run_late_clock_in_watch()$$);

notify pgrst, 'reload schema';
