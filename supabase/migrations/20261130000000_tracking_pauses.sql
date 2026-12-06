-- =====================================================================
-- 1) Shift pauses: while no location reaches us (location turned off,
--    permission removed, app closed, phone off), the shift is paused and
--    that time is not paid. It resumes by itself as soon as locations
--    arrive again. Managers see exactly when the location stopped.
-- 2) Clock-in check with the phone's own fingerprint / face unlock
--    (Android app) instead of a passkey.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------
alter table public.company_settings
  add column if not exists pause_when_no_location boolean not null default true,
  add column if not exists face_id_method text not null default 'passkey'
    check (face_id_method in ('passkey', 'phone'));
grant update (pause_when_no_location, face_id_method) on public.company_settings to authenticated;

-- Seconds of the shift that were paused (filled in when the shift ends).
alter table public.time_entries add column if not exists paused_seconds integer not null default 0;

-- Last time this person passed the phone's fingerprint / face unlock in the app.
alter table public.profiles add column if not exists phone_unlock_at timestamptz;

-- ---------------------------------------------------------------------
-- Problems the app reported (or the server noticed): why location stopped.
-- ---------------------------------------------------------------------
create table if not exists public.tracking_problems (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  time_entry_id  uuid not null references public.time_entries (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  reason         text not null,        -- location_off | permission_denied | no_location
  started_at     timestamptz not null,
  ended_at       timestamptz,
  created_at     timestamptz not null default now()
);
create index if not exists tracking_problems_entry on public.tracking_problems (time_entry_id, started_at);

alter table public.tracking_problems enable row level security;
drop policy if exists "See own problems or managers see all" on public.tracking_problems;
create policy "See own problems or managers see all" on public.tracking_problems
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_manager()));
drop policy if exists "Current company only" on public.tracking_problems;
create policy "Current company only" on public.tracking_problems
  as restrictive for all to authenticated
  using (company_id = (select public.current_company_id()));
grant select on public.tracking_problems to authenticated;
revoke all on public.tracking_problems from anon;

-- ---------------------------------------------------------------------
-- The pauses of a shift: every stretch longer than 5 minutes with no
-- location (or longer than 1 minute while the app reported a problem).
-- ended_at is null while the pause is still going on.
-- ---------------------------------------------------------------------
create or replace function public._shift_gaps(
  p_entry uuid, p_company uuid, p_start timestamptz, p_end timestamptz
)
returns table (started_at timestamptz, ended_at timestamptz, reason text)
language sql stable
set search_path = ''
as $$
  with pts as (
    select p_start as t
    union all
    select lp.recorded_at from public.location_pings lp
    where lp.time_entry_id = p_entry and lp.recorded_at > p_start
      and lp.recorded_at < coalesce(p_end, now())
    union all
    select coalesce(p_end, now())
  ),
  seq as (
    select t, lead(t) over (order by t) as nxt from pts
  ),
  gaps as (
    select seq.t, seq.nxt,
           (select tp.reason from public.tracking_problems tp
            where tp.time_entry_id = p_entry
              and tp.started_at < seq.nxt
              and coalesce(tp.ended_at, 'infinity'::timestamptz) > seq.t
            order by (tp.reason = 'no_location'), tp.started_at desc
            limit 1) as reason
    from seq
    where seq.nxt is not null and seq.nxt - seq.t > interval '1 minute'
  )
  select g.t,
         case when p_end is null and g.nxt >= now() then null else g.nxt end,
         coalesce(g.reason, 'no_location')
  from gaps g
  where coalesce((select cs.pause_when_no_location from public.company_settings cs
                  where cs.company_id = p_company), true)
    and (g.nxt - g.t > interval '5 minutes' or (g.reason is not null and g.reason <> 'no_location'))
  order by g.t;
$$;

-- For the screens: the pauses of one shift (same visibility as the shift's locations).
create or replace function public.shift_pauses(p_time_entry_id uuid)
returns table (started_at timestamptz, ended_at timestamptz, reason text)
language plpgsql stable security definer
set search_path = ''
as $$
declare
  v public.time_entries;
begin
  select * into v from public.time_entries where id = p_time_entry_id;
  if v.id is null
     or v.company_id <> public.current_company_id()
     or (v.user_id <> (select auth.uid()) and not public.is_manager()) then
    return;
  end if;
  return query select * from public._shift_gaps(v.id, v.company_id, v.clock_in_at, v.clock_out_at);
end;
$$;
grant execute on function public.shift_pauses(uuid) to authenticated;

-- Paused seconds are saved on the shift when it ends (or its times are edited).
create or replace function public.set_paused_seconds()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if new.clock_out_at is null then
    new.paused_seconds := 0;
  elsif tg_op = 'INSERT'
     or old.clock_out_at is distinct from new.clock_out_at
     or old.clock_in_at is distinct from new.clock_in_at then
    new.paused_seconds := coalesce((
      select round(sum(extract(epoch from coalesce(g.ended_at, new.clock_out_at) - g.started_at)))::int
      from public._shift_gaps(new.id, new.company_id, new.clock_in_at, new.clock_out_at) g
    ), 0);
    -- Close any problem still open when the shift ends.
    update public.tracking_problems set ended_at = new.clock_out_at
    where time_entry_id = new.id and ended_at is null;
  end if;
  return new;
end;
$$;

drop trigger if exists time_entries_paused_seconds on public.time_entries;
create trigger time_entries_paused_seconds
  before insert or update of clock_in_at, clock_out_at on public.time_entries
  for each row execute function public.set_paused_seconds();

-- ---------------------------------------------------------------------
-- The app reports why location stopped (location off, permission removed).
-- ---------------------------------------------------------------------
create or replace function public.report_tracking_problem(p_reason text)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_entry public.time_entries;
begin
  select * into v_entry from public.time_entries where user_id = v_uid and clock_out_at is null;
  if v_entry.id is null then
    return;
  end if;
  if p_reason is null then
    update public.tracking_problems set ended_at = now()
    where time_entry_id = v_entry.id and ended_at is null;
    return;
  end if;
  if p_reason not in ('location_off', 'permission_denied') then
    raise exception 'Unknown reason';
  end if;
  if exists (select 1 from public.tracking_problems
             where time_entry_id = v_entry.id and ended_at is null and reason = p_reason) then
    return;
  end if;
  insert into public.tracking_problems (company_id, time_entry_id, user_id, reason, started_at)
  values (v_entry.company_id, v_entry.id, v_uid, p_reason, now());
  perform public.notify_managers(v_entry.company_id, 'tracking_paused', 'Shift paused: location blocked',
    format('%s %s at %s. Their shift is paused until location is back on.',
           (select full_name from public.profiles where id = v_uid),
           case p_reason when 'location_off' then 'turned off location'
                         else 'removed the app''s location permission' end,
           to_char(now() at time zone coalesce((select timezone from public.company_settings
                                                 where company_id = v_entry.company_id), 'UTC'), 'HH12:MI AM')),
    'live');
end;
$$;
grant execute on function public.report_tracking_problem(text) to authenticated;

-- Locations arriving again end the open problems (the shift resumes).
create or replace function public.record_locations(p_points jsonb)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_entry public.time_entries;
  v_site  public.job_sites;
  v_count integer;
  v_last  timestamptz;
begin
  select * into v_entry from public.time_entries
  where user_id = v_uid and clock_out_at is null;

  if v_entry.id is null then
    return 0;
  end if;

  select * into v_site from public.job_sites where id = v_entry.job_site_id;

  with ins as (
    insert into public.location_pings (user_id, time_entry_id, recorded_at, lat, lng, accuracy_m, inside_site)
    select v_uid, v_entry.id, pt.recorded_at, pt.lat, pt.lng, pt.accuracy,
           case when v_site.id is null then null
                else public.distance_m(v_site.lat, v_site.lng, pt.lat, pt.lng) <= v_site.radius_m + 50 end
    from (
      select (p ->> 'lat')::double precision         as lat,
             (p ->> 'lng')::double precision         as lng,
             (p ->> 'accuracy')::real                as accuracy,
             (p ->> 'recorded_at')::timestamptz      as recorded_at
      from jsonb_array_elements(p_points) as p
    ) pt
    where pt.lat is not null and pt.lng is not null
      and pt.recorded_at >= v_entry.clock_in_at
      and pt.recorded_at <= now() + interval '5 minutes'
    order by pt.recorded_at
    returning recorded_at
  )
  select count(*), max(recorded_at) into v_count, v_last from ins;

  if v_last is not null then
    update public.tracking_problems set ended_at = greatest(started_at, v_last)
    where time_entry_id = v_entry.id and ended_at is null and v_last > started_at;
  end if;

  return v_count;
end;
$$;

-- ---------------------------------------------------------------------
-- Every minute: notice shifts with no location for 5+ minutes (app closed,
-- phone off, no signal), mark them and tell the person and the managers.
-- ---------------------------------------------------------------------
create or replace function public.run_tracking_watch()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  r       record;
  v_count integer := 0;
begin
  for r in
    select te.id, te.user_id, te.company_id,
           greatest(te.clock_in_at, coalesce(max(lp.recorded_at), te.clock_in_at)) as seen,
           coalesce(cs.timezone, 'UTC') as tz
    from public.time_entries te
    left join public.location_pings lp on lp.time_entry_id = te.id
    left join public.company_settings cs on cs.company_id = te.company_id
    where te.clock_out_at is null
      and coalesce(cs.pause_when_no_location, true)
      and not exists (select 1 from public.tracking_problems tp
                      where tp.time_entry_id = te.id and tp.ended_at is null)
    group by te.id, te.user_id, te.company_id, te.clock_in_at, cs.timezone
    having now() - greatest(te.clock_in_at, coalesce(max(lp.recorded_at), te.clock_in_at)) > interval '5 minutes'
  loop
    v_count := v_count + 1;
    insert into public.tracking_problems (company_id, time_entry_id, user_id, reason, started_at)
    values (r.company_id, r.id, r.user_id, 'no_location', r.seen);
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, r.company_id, 'tracking_paused', 'Your shift is paused',
            'We stopped getting your location. Open the TeamBox app and keep location on to resume your shift.',
            'clock');
    perform public.notify_managers(r.company_id, 'tracking_paused', 'Shift paused: no location',
      format('No location from %s since %s (app closed, location off, or no signal). Their shift is paused until it comes back.',
             (select full_name from public.profiles where id = r.user_id),
             to_char(r.seen at time zone r.tz, 'HH12:MI AM')),
      'live');
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.run_tracking_watch() from public, anon, authenticated;

select cron.unschedule('team-clock-tracking-watch')
where exists (select 1 from cron.job where jobname = 'team-clock-tracking-watch');
select cron.schedule('team-clock-tracking-watch', '* * * * *', $$select public.run_tracking_watch()$$);

-- ---------------------------------------------------------------------
-- Live view: also says if the shift is paused and why.
-- ---------------------------------------------------------------------
create or replace view public.current_shifts
with (security_invoker = true) as
select
  te.id                                   as time_entry_id,
  te.user_id,
  p.full_name,
  te.job_site_id,
  s.name                                  as site_name,
  te.clock_in_at,
  coalesce(lp.recorded_at, te.clock_in_at) as last_seen_at,
  coalesce(lp.lat, te.clock_in_lat)       as last_lat,
  coalesce(lp.lng, te.clock_in_lng)       as last_lng,
  coalesce(lp.inside_site, true)          as last_inside,
  tp.reason                               as tracking_problem,
  tp.started_at                           as tracking_problem_since
from public.time_entries te
join public.profiles p on p.id = te.user_id
left join public.job_sites s on s.id = te.job_site_id
left join lateral (
  select recorded_at, lat, lng, inside_site
  from public.location_pings
  where time_entry_id = te.id
  order by recorded_at desc
  limit 1
) lp on true
left join lateral (
  select reason, started_at
  from public.tracking_problems
  where time_entry_id = te.id and ended_at is null
  order by (reason = 'no_location'), started_at desc
  limit 1
) tp on true
where te.clock_out_at is null;

-- ---------------------------------------------------------------------
-- Phone fingerprint / face unlock (checked by the app), then clock in/out.
-- ---------------------------------------------------------------------
create or replace function public.confirm_phone_unlock()
returns void
language sql security definer
set search_path = ''
as $$
  update public.profiles set phone_unlock_at = now() where id = (select auth.uid());
$$;
grant execute on function public.confirm_phone_unlock() to authenticated;

create or replace function public.require_face_id_for_clock()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid    uuid := (select auth.uid());
  v_method text;
begin
  if v_uid is null or v_uid <> new.user_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and not (old.clock_out_at is null and new.clock_out_at is not null) then
    return new;
  end if;
  select case when require_face_id then face_id_method end into v_method
  from public.company_settings where company_id = new.company_id;
  if v_method is null then
    return new;
  end if;
  if coalesce((select face_id_exempt from public.company_members
               where company_id = new.company_id and user_id = v_uid), false) then
    return new;
  end if;
  if public.has_recent_face_id() then
    return new;
  end if;
  if v_method = 'phone' and exists (select 1 from public.profiles
                                    where id = v_uid and phone_unlock_at > now() - interval '5 minutes') then
    return new;
  end if;
  raise exception 'Confirm with Face ID or fingerprint first, then try again.'
    using hint = 'face_id_required';
end;
$$;

-- ---------------------------------------------------------------------
-- API: paid hours leave out paused time.
-- ---------------------------------------------------------------------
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
    round(sum(greatest(0, extract(epoch from te.clock_out_at - te.clock_in_at) - te.paused_seconds) / 3600), 2),
    round(sum(greatest(0, extract(epoch from te.clock_out_at - te.clock_in_at) - te.paused_seconds) / 3600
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
    round(greatest(0, extract(epoch from te.clock_out_at - te.clock_in_at) - te.paused_seconds) / 3600, 2),
    coalesce(te.hourly_rate, m.hourly_rate),
    round(greatest(0, extract(epoch from te.clock_out_at - te.clock_in_at) - te.paused_seconds) / 3600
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

do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tracking_problems') then
    alter publication supabase_realtime add table public.tracking_problems;
  end if;
end;
$$;

commit;
