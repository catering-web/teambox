-- =====================================================================
-- Optional: auto clock-out when someone stays OUTSIDE the job site's
-- geofence for too long. Off by default; turn on in Settings.
-- The shift ends at the moment they left the site.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

alter table public.company_settings
  add column outside_fence_minutes integer check (outside_fence_minutes between 5 and 600);
grant update (outside_fence_minutes) on public.company_settings to authenticated;

alter table public.time_entries drop constraint if exists time_entries_clock_out_reason_check;
alter table public.time_entries add constraint time_entries_clock_out_reason_check
  check (clock_out_reason in ('employee', 'manager', 'auto_max_hours', 'auto_location_off', 'auto_left_site'));

create or replace function public.run_fence_clock_out()
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_minutes integer;
  r         record;
  v_count   integer := 0;
begin
  select outside_fence_minutes into v_minutes from public.company_settings where id = 1;
  if v_minutes is null then
    return 0;
  end if;

  for r in
    with last_in as (
      -- Last time each open shift was seen inside the fence (clock-in counts).
      select te.id,
             greatest(te.clock_in_at,
                      coalesce(max(lp.recorded_at) filter (where lp.inside_site is not false), te.clock_in_at)) as last_inside
      from public.time_entries te
      left join public.location_pings lp on lp.time_entry_id = te.id
      where te.clock_out_at is null
      group by te.id, te.clock_in_at
    ),
    left_site as (
      -- First point outside after that = when they left. Every point since is outside.
      select li.id, min(lp.recorded_at) as left_at
      from last_in li
      join public.location_pings lp
        on lp.time_entry_id = li.id and lp.recorded_at > li.last_inside and lp.inside_site = false
      group by li.id
    )
    update public.time_entries te
    set clock_out_at = ls.left_at,
        clock_out_inside = false,
        clock_out_reason = 'auto_left_site'
    from left_site ls
    where te.id = ls.id
      and te.clock_out_at is null
      and now() - ls.left_at > make_interval(mins => v_minutes)
    returning te.user_id, te.job_site_id
  loop
    v_count := v_count + 1;
    insert into public.notifications (user_id, kind, title, body, link)
    values (r.user_id, 'auto_clock_out', 'You were clocked out automatically',
            format('You were outside the job site for more than %s minutes. Your shift ended when you left.', v_minutes),
            'clock');
    perform public.notify_managers('auto_clock_out', 'Auto clock-out: left the job site',
      format('%s left %s and stayed out for %s minutes.',
             coalesce(nullif((select full_name from public.profiles where id = r.user_id), ''), 'Someone'),
             coalesce((select name from public.job_sites where id = r.job_site_id), 'the job site'),
             v_minutes),
      'timesheets');
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.run_fence_clock_out() from public, anon, authenticated;

select cron.schedule('team-clock-fence-clock-out', '*/5 * * * *', $$select public.run_fence_clock_out()$$);
