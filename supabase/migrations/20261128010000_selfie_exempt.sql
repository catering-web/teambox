-- =====================================================================
-- Managers can excuse a person from the clock-in selfie
-- (same place as the Face ID excuse, in the Employees tab).
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

alter table public.profiles
  add column selfie_exempt boolean not null default false;
grant update (selfie_exempt) on public.profiles to authenticated;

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
  if p_photo_path is null
     and (select require_selfie from public.company_settings where id = 1)
     and not coalesce((select selfie_exempt from public.profiles where id = v_uid), false) then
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
