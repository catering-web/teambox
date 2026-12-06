-- =====================================================================
-- Manager invite link: a second company code. Whoever joins with it
-- becomes a manager (still waiting for approval). Only admins see it.
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

alter table public.companies
  add column manager_join_code text unique
  default upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8));
update public.companies
set manager_join_code = upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8))
where manager_join_code is null;
alter table public.companies alter column manager_join_code set not null;

-- Which company (and which role) a code gives.
create or replace function public.resolve_join_code(p_code text)
returns table (company_id uuid, role public.user_role)
language sql stable security definer
set search_path = ''
as $$
  select c.id,
         case when c.manager_join_code = upper(trim(p_code)) then 'manager'::public.user_role
              else 'employee'::public.user_role end
  from public.companies c
  where length(trim(coalesce(p_code, ''))) >= 6
    and (c.join_code = upper(trim(p_code)) or c.manager_join_code = upper(trim(p_code)))
  limit 1;
$$;
revoke execute on function public.resolve_join_code(text) from public, anon, authenticated;

create or replace function public.join_company(p_code text)
returns uuid
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_id   uuid;
  v_role public.user_role;
  v_new  boolean;
  v_name text;
begin
  select company_id, role into v_id, v_role from public.resolve_join_code(p_code);
  if v_id is null then
    raise exception 'That company code was not found. Check it with your manager.';
  end if;

  insert into public.company_members (company_id, user_id, role) values (v_id, v_uid, v_role)
  on conflict do nothing;
  v_new := found;
  update public.profiles set current_company_id = v_id where id = v_uid;

  if v_new then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(v_id, 'join_request',
      case when v_role = 'manager' then 'New manager waiting for approval' else 'New employee waiting for approval' end,
      coalesce(nullif(v_name, ''), 'Someone') || ' asked to join. Approve them in Employees.', 'employees');
  end if;
  return v_id;
end;
$$;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code    text := coalesce(new.raw_user_meta_data ->> 'join_code', '');
  v_name    text := coalesce(new.raw_user_meta_data ->> 'full_name', '');
  v_company uuid;
  v_role    public.user_role;
begin
  insert into public.profiles (id, full_name, phone, role, active)
  values (new.id, v_name, new.phone, 'employee', false);

  if trim(v_code) <> '' then
    select company_id, role into v_company, v_role from public.resolve_join_code(v_code);
    if v_company is not null then
      insert into public.company_members (company_id, user_id, role) values (v_company, new.id, v_role);
      update public.profiles set current_company_id = v_company where id = new.id;
      perform public.notify_managers(v_company, 'join_request',
        case when v_role = 'manager' then 'New manager waiting for approval' else 'New employee waiting for approval' end,
        coalesce(nullif(v_name, ''), 'Someone') || ' signed up. Approve them in Employees.', 'employees');
    end if;
  end if;
  return new;
end;
$$;

-- Same rules as before, plus: only an admin can approve a manager or admin.
create or replace function public.guard_member_update()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_my_role public.user_role;
begin
  if v_uid is null then
    return new;
  end if;
  select role into v_my_role from public.company_members
  where company_id = old.company_id and user_id = v_uid and active;

  if new.role is distinct from old.role and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change roles';
  end if;
  if new.active and not old.active and new.role in ('admin', 'manager')
     and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can approve a manager';
  end if;
  if new.user_id = v_uid and (new.role is distinct from old.role or new.active is distinct from old.active) then
    raise exception 'You cannot change your own role or approval';
  end if;
  if new.user_id = v_uid and new.hourly_rate is distinct from old.hourly_rate
     and coalesce(v_my_role::text, '') <> 'admin' then
    raise exception 'Only an admin can change their own pay rate';
  end if;
  return new;
end;
$$;

-- Sign-up page: company name, form size, and whether the link is the manager one.
drop function public.company_for_join_code(text);
create function public.company_for_join_code(p_code text)
returns table (name text, form_questions integer, as_manager boolean)
language sql stable security definer
set search_path = ''
as $$
  select c.name,
         (select count(*)::int from public.form_questions q where q.company_id = c.id and q.active),
         r.role = 'manager'
  from public.resolve_join_code(p_code) r
  join public.companies c on c.id = r.company_id;
$$;
revoke execute on function public.company_for_join_code(text) from public;
grant execute on function public.company_for_join_code(text) to anon, authenticated;

-- Admins can make a new code for either link.
drop function public.reset_join_code();
create function public.reset_join_code(p_manager boolean default false)
returns text
language plpgsql security definer
set search_path = ''
as $$
declare
  v_code text := upper(substr(encode(extensions.gen_random_bytes(8), 'hex'), 1, 8));
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change the company code';
  end if;
  if p_manager then
    update public.companies set manager_join_code = v_code where id = public.current_company_id();
  else
    update public.companies set join_code = v_code where id = public.current_company_id();
  end if;
  return v_code;
end;
$$;
revoke execute on function public.reset_join_code(boolean) from public, anon;
grant execute on function public.reset_join_code(boolean) to authenticated;

-- my_companies(): admins also get the manager code.
drop function public.my_companies();
create function public.my_companies()
returns table (
  id uuid,
  name text,
  role public.user_role,
  active boolean,
  is_current boolean,
  hourly_rate numeric,
  face_id_exempt boolean,
  selfie_exempt boolean,
  join_code text,
  manager_join_code text,
  unread integer,
  form_questions integer,
  form_done boolean
)
language sql stable security definer
set search_path = ''
as $$
  select
    c.id, c.name, m.role, m.active,
    c.id = public.current_company_id(),
    m.hourly_rate, m.face_id_exempt, m.selfie_exempt,
    case when m.active and m.role in ('admin', 'manager') then c.join_code end,
    case when m.active and m.role = 'admin' then c.manager_join_code end,
    (select count(*)::int from public.notifications n
      where n.user_id = m.user_id and n.company_id = c.id and n.read_at is null),
    (select count(*)::int from public.form_questions q where q.company_id = c.id and q.active),
    m.form_completed_at is not null
  from public.company_members m
  join public.companies c on c.id = m.company_id
  where m.user_id = (select auth.uid())
  order by c.created_at;
$$;
revoke execute on function public.my_companies() from public, anon;
grant execute on function public.my_companies() to authenticated;

commit;
