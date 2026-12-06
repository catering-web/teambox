-- =====================================================================
-- Give signed-in users access to the tables.
--
-- Newer Supabase projects no longer grant table access automatically,
-- so it must be granted explicitly. Row-level security policies (from the
-- first migration) still decide WHICH rows each person can see or change:
-- employees only their own, managers everyone's.
--
-- How to apply: SQL Editor -> New query -> paste this file -> Run.
-- =====================================================================

grant usage on schema public to authenticated;

-- Profiles: everyone reads (filtered by policy); only these columns are editable.
grant select on public.profiles to authenticated;
grant update (full_name, phone, role, active) on public.profiles to authenticated;

-- Job sites: managers manage them (policies block employees from writing).
grant select, insert, update, delete on public.job_sites to authenticated;

-- Shifts: employees write only via clock_in/clock_out; managers can correct.
grant select, update, delete on public.time_entries to authenticated;

-- Location points: written only via record_locations.
grant select on public.location_pings to authenticated;

-- Live view for the dashboard.
grant select on public.current_shifts to authenticated;

-- Helper functions used by the security policies.
grant execute on function public.is_manager() to authenticated;
grant execute on function public.distance_m(double precision, double precision, double precision, double precision) to authenticated;
