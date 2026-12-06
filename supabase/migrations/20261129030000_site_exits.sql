-- =====================================================================
-- Record every time someone leaves their job site's geofence during a
-- shift (and when they came back), so it stays marked on the shift.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

create table public.site_exits (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  time_entry_id  uuid not null references public.time_entries (id) on delete cascade,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  left_at        timestamptz not null,
  returned_at    timestamptz,             -- null = never came back before clocking out
  max_distance_m integer,                 -- farthest point from the site while away
  created_at     timestamptz not null default now()
);
create index site_exits_entry on public.site_exits (time_entry_id, left_at);
create index site_exits_company_time on public.site_exits (company_id, left_at desc);

alter table public.site_exits enable row level security;
create policy "See own exits or managers see all" on public.site_exits
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_manager()));
create policy "Current company only" on public.site_exits
  as restrictive for all to authenticated
  using (company_id = (select public.current_company_id()));
grant select on public.site_exits to authenticated;
revoke all on public.site_exits from anon;

-- Runs for every location point: opens an exit when someone goes from inside
-- to outside the fence, closes it when they come back, and keeps the
-- farthest distance up to date.
create or replace function public.track_site_exits()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_prev boolean;
  v_dist integer;
begin
  if new.inside_site is null then
    return new;
  end if;

  select lp.inside_site into v_prev
  from public.location_pings lp
  where lp.time_entry_id = new.time_entry_id and lp.inside_site is not null
    and lp.recorded_at < new.recorded_at
  order by lp.recorded_at desc
  limit 1;

  if not new.inside_site then
    select round(public.distance_m(s.lat, s.lng, new.lat, new.lng))::int into v_dist
    from public.time_entries te join public.job_sites s on s.id = te.job_site_id
    where te.id = new.time_entry_id;

    if coalesce(v_prev, true) then
      insert into public.site_exits (company_id, time_entry_id, user_id, left_at, max_distance_m)
      values (new.company_id, new.time_entry_id, new.user_id, new.recorded_at, v_dist);
    else
      update public.site_exits
      set max_distance_m = greatest(coalesce(max_distance_m, 0), coalesce(v_dist, 0))
      where time_entry_id = new.time_entry_id and returned_at is null;
    end if;
  elsif v_prev = false then
    update public.site_exits
    set returned_at = new.recorded_at
    where time_entry_id = new.time_entry_id and returned_at is null and left_at <= new.recorded_at;
  end if;
  return new;
end;
$$;

create trigger location_pings_site_exits
  after insert on public.location_pings
  for each row execute function public.track_site_exits();

-- Store points oldest first, so exits and returns are detected in order.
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
begin
  select * into v_entry from public.time_entries
  where user_id = v_uid and clock_out_at is null;

  if v_entry.id is null then
    return 0;
  end if;

  select * into v_site from public.job_sites where id = v_entry.job_site_id;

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
  order by pt.recorded_at;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Fill in exits for shifts recorded before today.
do $$
declare
  p       record;
  v_entry uuid;
  v_prev  boolean;
  v_open  uuid;
  v_dist  integer;
begin
  for p in
    select lp.*, s.lat as site_lat, s.lng as site_lng
    from public.location_pings lp
    join public.time_entries te on te.id = lp.time_entry_id
    left join public.job_sites s on s.id = te.job_site_id
    where lp.inside_site is not null
    order by lp.time_entry_id, lp.recorded_at
  loop
    if v_entry is distinct from p.time_entry_id then
      v_entry := p.time_entry_id;
      v_prev := true;
      v_open := null;
    end if;
    v_dist := case when p.site_lat is null then null
                   else round(public.distance_m(p.site_lat, p.site_lng, p.lat, p.lng))::int end;
    if not p.inside_site and v_prev then
      insert into public.site_exits (company_id, time_entry_id, user_id, left_at, max_distance_m)
      values (p.company_id, p.time_entry_id, p.user_id, p.recorded_at, v_dist)
      returning id into v_open;
    elsif not p.inside_site and v_open is not null then
      update public.site_exits set max_distance_m = greatest(coalesce(max_distance_m, 0), coalesce(v_dist, 0)) where id = v_open;
    elsif p.inside_site and not v_prev and v_open is not null then
      update public.site_exits set returned_at = p.recorded_at where id = v_open;
      v_open := null;
    end if;
    v_prev := p.inside_site;
  end loop;
end;
$$;

alter publication supabase_realtime add table public.site_exits;

commit;
