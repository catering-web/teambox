-- =====================================================================
-- My account: change my own name, and choose which notifications I get.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

-- Kinds of notifications this person turned off, e.g. {task,schedule}.
-- Also holds the manager pop-up alerts shown by the app: alert_left_site,
-- alert_no_location, alert_long_shift, and 'popups' (phone/desktop pop-ups).
alter table public.profiles add column if not exists notifications_off text[] not null default '{}';

create or replace function public.set_my_name(p_name text)
returns void
language plpgsql security definer
set search_path = ''
as $$
begin
  if p_name is null or length(trim(p_name)) < 2 or length(trim(p_name)) > 80 then
    raise exception 'Enter your full name (2 to 80 characters).';
  end if;
  update public.profiles set full_name = trim(p_name) where id = (select auth.uid());
end;
$$;
grant execute on function public.set_my_name(text) to authenticated;

create or replace function public.set_notifications_off(p_kinds text[])
returns void
language sql security definer
set search_path = ''
as $$
  update public.profiles
  set notifications_off = coalesce((select array_agg(distinct k) from unnest(p_kinds) k
                                    where k ~ '^[a-z_]{1,40}$'), '{}')
  where id = (select auth.uid());
$$;
grant execute on function public.set_notifications_off(text[]) to authenticated;

-- Notifications someone turned off are simply not created for them.
create or replace function public.skip_muted_notifications()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
begin
  if exists (select 1 from public.profiles
             where id = new.user_id and new.kind = any (notifications_off)) then
    return null;
  end if;
  return new;
end;
$$;

drop trigger if exists notifications_skip_muted on public.notifications;
create trigger notifications_skip_muted
  before insert on public.notifications
  for each row execute function public.skip_muted_notifications();

commit;
