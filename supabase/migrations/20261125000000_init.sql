-- =====================================================================
-- HR platform: initial schema
-- Employees, job sites (geofences), time clock, and location tracking.
--
-- How to apply: open your Supabase project -> SQL Editor -> New query,
-- paste this whole file, and click Run.
-- =====================================================================

create extension if not exists postgis with schema extensions;

-- ---------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------

create type public.user_role as enum ('admin', 'manager', 'employee');

-- One row per person who can sign in. Created automatically on sign-up.
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  phone       text,
  role        public.user_role not null default 'employee',
  -- New sign-ups stay inactive until a manager approves them.
  active      boolean not null default false,
  created_at  timestamptz not null default now()
);

-- A place people work. The geofence is a circle: center + radius.
create table public.job_sites (
  id          uuid primary key default gen_random_uuid(),
  name        text not null,
  address     text,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  radius_m    integer not null default 150 check (radius_m between 25 and 5000),
  active      boolean not null default true,
  created_at  timestamptz not null default now()
);

-- One row per shift worked (clock in -> clock out).
create table public.time_entries (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references public.profiles (id) on delete cascade,
  job_site_id         uuid references public.job_sites (id) on delete set null,
  clock_in_at         timestamptz not null default now(),
  clock_in_lat        double precision,
  clock_in_lng        double precision,
  clock_in_accuracy_m real,
  clock_out_at        timestamptz,
  clock_out_lat       double precision,
  clock_out_lng       double precision,
  clock_out_inside    boolean,
  notes               text,
  created_at          timestamptz not null default now(),
  check (clock_out_at is null or clock_out_at >= clock_in_at)
);

-- Nobody can be clocked in twice at the same time.
create unique index time_entries_one_open_per_user
  on public.time_entries (user_id) where clock_out_at is null;
create index time_entries_user_clock_in on public.time_entries (user_id, clock_in_at desc);
create index time_entries_clock_in on public.time_entries (clock_in_at desc);

-- GPS points recorded while an employee is clocked in (never off the clock).
create table public.location_pings (
  id             bigint generated always as identity primary key,
  user_id        uuid not null references public.profiles (id) on delete cascade,
  time_entry_id  uuid not null references public.time_entries (id) on delete cascade,
  recorded_at    timestamptz not null,
  lat            double precision not null,
  lng            double precision not null,
  accuracy_m     real,
  inside_site    boolean,
  created_at     timestamptz not null default now()
);

create index location_pings_entry_time on public.location_pings (time_entry_id, recorded_at desc);
create index location_pings_user_time on public.location_pings (user_id, recorded_at desc);

-- ---------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------

-- Distance in meters between two lat/lng points (uses PostGIS geography).
create or replace function public.distance_m(
  lat1 double precision, lng1 double precision,
  lat2 double precision, lng2 double precision
) returns double precision
language sql immutable
set search_path = ''
as $$
  select extensions.st_distance(
    extensions.st_setsrid(extensions.st_makepoint(lng1, lat1), 4326)::extensions.geography,
    extensions.st_setsrid(extensions.st_makepoint(lng2, lat2), 4326)::extensions.geography
  );
$$;

-- True when the signed-in user is an active admin or manager.
create or replace function public.is_manager()
returns boolean
language sql stable security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid())
      and role in ('admin', 'manager')
      and active
  );
$$;

-- Create a profile for every new sign-up.
-- The very first person to sign up becomes an active admin.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_first boolean := not exists (select 1 from public.profiles);
begin
  insert into public.profiles (id, full_name, phone, role, active)
  values (
    new.id,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.phone,
    case when v_first then 'admin'::public.user_role else 'employee'::public.user_role end,
    v_first
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- Only admins may change roles; nobody may change their own role or approval.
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
  return new;
end;
$$;

create trigger profiles_guard_update
  before update on public.profiles
  for each row execute function public.guard_profile_update();

-- ---------------------------------------------------------------------
-- Time clock (called from the mobile app).
-- The geofence check happens here on the server so it can't be faked
-- by editing the app.
-- ---------------------------------------------------------------------

create or replace function public.clock_in(
  p_lat double precision,
  p_lng double precision,
  p_accuracy_m real default null
) returns public.time_entries
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid   uuid := (select auth.uid());
  v_site  public.job_sites;
  v_entry public.time_entries;
  -- Allow for GPS error, but never more than 50 m of slack.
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

  select s.* into v_site
  from public.job_sites s
  where s.active
    and public.distance_m(s.lat, s.lng, p_lat, p_lng) <= s.radius_m + v_slack
  order by public.distance_m(s.lat, s.lng, p_lat, p_lng)
  limit 1;

  if v_site.id is null then
    raise exception 'You are not at a job site. Move closer and try again.';
  end if;

  insert into public.time_entries (user_id, job_site_id, clock_in_lat, clock_in_lng, clock_in_accuracy_m)
  values (v_uid, v_site.id, p_lat, p_lng, p_accuracy_m)
  returning * into v_entry;

  insert into public.location_pings (user_id, time_entry_id, recorded_at, lat, lng, accuracy_m, inside_site)
  values (v_uid, v_entry.id, v_entry.clock_in_at, p_lat, p_lng, p_accuracy_m, true);

  return v_entry;
end;
$$;

create or replace function public.clock_out(
  p_lat double precision default null,
  p_lng double precision default null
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

  select * into v_site from public.job_sites where id = v_entry.job_site_id;
  if p_lat is not null and p_lng is not null and v_site.id is not null then
    v_inside := public.distance_m(v_site.lat, v_site.lng, p_lat, p_lng) <= v_site.radius_m + 50;
  end if;

  update public.time_entries
  set clock_out_at = now(),
      clock_out_lat = p_lat,
      clock_out_lng = p_lng,
      clock_out_inside = v_inside
  where id = v_entry.id
  returning * into v_entry;

  return v_entry;
end;
$$;

-- Background tracking uploads batches of GPS points here.
-- p_points: [{ "lat": .., "lng": .., "accuracy": .., "recorded_at": "ISO time" }, ...]
-- Points are only stored while the user is clocked in.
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
    and pt.recorded_at <= now() + interval '5 minutes';

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke execute on function public.clock_in(double precision, double precision, real) from public, anon;
revoke execute on function public.clock_out(double precision, double precision) from public, anon;
revoke execute on function public.record_locations(jsonb) from public, anon;
grant execute on function public.clock_in(double precision, double precision, real) to authenticated;
grant execute on function public.clock_out(double precision, double precision) to authenticated;
grant execute on function public.record_locations(jsonb) to authenticated;

-- ---------------------------------------------------------------------
-- Dashboard view: who is on the clock right now and where they were last seen
-- ---------------------------------------------------------------------

create view public.current_shifts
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
  coalesce(lp.inside_site, true)          as last_inside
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
where te.clock_out_at is null;

-- ---------------------------------------------------------------------
-- Row-level security: employees see only their own data,
-- managers see everything.
-- ---------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.job_sites      enable row level security;
alter table public.time_entries   enable row level security;
alter table public.location_pings enable row level security;

-- profiles
create policy "See own profile or managers see all" on public.profiles
  for select to authenticated
  using (id = (select auth.uid()) or (select public.is_manager()));

create policy "Managers update profiles" on public.profiles
  for update to authenticated
  using ((select public.is_manager()))
  with check ((select public.is_manager()));

-- job sites
create policy "Signed-in users see job sites" on public.job_sites
  for select to authenticated
  using (true);

create policy "Managers add job sites" on public.job_sites
  for insert to authenticated
  with check ((select public.is_manager()));

create policy "Managers edit job sites" on public.job_sites
  for update to authenticated
  using ((select public.is_manager()))
  with check ((select public.is_manager()));

create policy "Managers delete job sites" on public.job_sites
  for delete to authenticated
  using ((select public.is_manager()));

-- time entries (employees write only through clock_in / clock_out)
create policy "See own shifts or managers see all" on public.time_entries
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_manager()));

create policy "Managers correct shifts" on public.time_entries
  for update to authenticated
  using ((select public.is_manager()))
  with check ((select public.is_manager()));

create policy "Managers delete shifts" on public.time_entries
  for delete to authenticated
  using ((select public.is_manager()));

-- location pings (written only through record_locations / clock_in)
create policy "See own pings or managers see all" on public.location_pings
  for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_manager()));

-- Logged-out visitors get nothing.
revoke all on public.profiles, public.job_sites, public.time_entries,
              public.location_pings, public.current_shifts from anon;

-- ---------------------------------------------------------------------
-- Live updates for the manager dashboard
-- ---------------------------------------------------------------------

alter publication supabase_realtime add table public.time_entries, public.location_pings;
