-- =====================================================================
-- Shift scheduling.
--
--   * Managers plan shifts weeks ahead (who, when, which job site).
--   * Shifts start as drafts; "Publish" makes them visible to employees
--     and notifies each person whose schedule changed.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

create table public.shifts (
  id            uuid primary key default gen_random_uuid(),
  company_id    uuid not null default public.current_company_id() references public.companies (id) on delete cascade,
  user_id       uuid references public.profiles (id) on delete cascade, -- who works it
  job_site_id   uuid references public.job_sites (id) on delete set null,
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  notes         text check (char_length(notes) <= 500),
  published_at  timestamptz,           -- null = draft (only managers see it)
  changed_at    timestamptz not null default now(), -- for "your schedule changed" alerts
  created_by    uuid references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '24 hours')
);
create index shifts_company_time on public.shifts (company_id, starts_at);
create index shifts_user_time on public.shifts (user_id, starts_at);

-- Editing a published shift turns it back into a draft until it's published again.
create or replace function public.shift_touch()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.starts_at, new.ends_at, new.user_id, new.job_site_id, new.notes)
     is distinct from (old.starts_at, old.ends_at, old.user_id, old.job_site_id, old.notes) then
    new.changed_at := now();
    if new.published_at is not distinct from old.published_at then
      new.published_at := null;
    end if;
  end if;
  return new;
end;
$$;

create trigger shifts_touch before update on public.shifts
  for each row execute function public.shift_touch();

alter table public.shifts enable row level security;

create policy "Employees see their published shifts; managers see all" on public.shifts
  for select to authenticated
  using ((user_id = (select auth.uid()) and published_at is not null) or (select public.is_manager()));
create policy "Managers add shifts" on public.shifts
  for insert to authenticated
  with check ((select public.is_manager()) and (user_id is null or (select public.in_current_company(user_id))));
create policy "Managers edit shifts" on public.shifts
  for update to authenticated
  using ((select public.is_manager()))
  with check ((select public.is_manager()) and (user_id is null or (select public.in_current_company(user_id))));
create policy "Managers delete shifts" on public.shifts
  for delete to authenticated using ((select public.is_manager()));
create policy "Current company only" on public.shifts
  as restrictive for all to authenticated
  using (company_id = (select public.current_company_id()))
  with check (company_id = (select public.current_company_id()));

grant select, insert, update, delete on public.shifts to authenticated;
revoke all on public.shifts from anon;

-- Publish every draft shift in a date range and tell each affected person.
create or replace function public.publish_shifts(p_from timestamptz, p_to timestamptz)
returns integer
language plpgsql security definer
set search_path = ''
as $$
declare
  v_company uuid := public.current_company_id();
  v_count   integer;
  r         record;
begin
  if not public.is_manager() then
    raise exception 'Only managers can publish the schedule';
  end if;

  with done as (
    update public.shifts
    set published_at = now()
    where company_id = v_company and published_at is null
      and starts_at >= p_from and starts_at < p_to
    returning user_id
  )
  select count(*)::int into v_count from done;

  for r in
    select distinct s.user_id
    from public.shifts s
    where s.company_id = v_company and s.user_id is not null
      and s.starts_at >= p_from and s.starts_at < p_to
      and s.published_at >= now() - interval '5 seconds'
  loop
    insert into public.notifications (user_id, company_id, kind, title, body, link)
    values (r.user_id, v_company, 'schedule', 'Your schedule was updated',
            'New or changed shifts for ' || to_char(p_from, 'Mon DD') || ' – ' || to_char(p_to - interval '1 day', 'Mon DD')
              || '. Open Schedule to see them.', 'schedule');
  end loop;

  return v_count;
end;
$$;

revoke execute on function public.publish_shifts(timestamptz, timestamptz) from public, anon;
grant execute on function public.publish_shifts(timestamptz, timestamptz) to authenticated;

alter publication supabase_realtime add table public.shifts;

commit;
