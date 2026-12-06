-- =====================================================================
-- Registration form for new employees.
--
--   * Each company's admin builds its own form (questions + answer types).
--   * New people fill it in after joining (while waiting for approval);
--     managers see the answers in Employees.
--   * Photos/documents go into the private photo storage, in the person's
--     own folder ("<user>/registration/...").
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

begin;

create type public.form_field as enum
  ('short_text', 'long_text', 'number', 'date', 'yes_no', 'choice', 'phone', 'email', 'photo');

create table public.form_questions (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default public.current_company_id() references public.companies (id) on delete cascade,
  label       text not null check (char_length(label) between 1 and 200),
  help        text check (char_length(help) <= 500),
  field       public.form_field not null default 'short_text',
  options     text[] not null default '{}', -- for 'choice'
  required    boolean not null default true,
  position    integer not null default 0,
  active      boolean not null default true, -- removed questions keep their old answers
  created_at  timestamptz not null default now(),
  check (field <> 'choice' or cardinality(options) >= 2)
);
create index form_questions_company on public.form_questions (company_id, position);

create table public.form_answers (
  question_id  uuid not null references public.form_questions (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  company_id   uuid not null references public.companies (id) on delete cascade,
  value        text check (char_length(value) <= 4000),
  updated_at   timestamptz not null default now(),
  primary key (question_id, user_id)
);
create index form_answers_user on public.form_answers (company_id, user_id);

alter table public.company_members add column form_completed_at timestamptz;

alter table public.form_questions enable row level security;
alter table public.form_answers   enable row level security;

-- Everyone in the company (also people still waiting for approval) sees the form.
create policy "Members see the form" on public.form_questions
  for select to authenticated using ((select public.is_company_member(company_id)));
create policy "Admins add questions" on public.form_questions
  for insert to authenticated with check ((select public.is_admin()));
create policy "Admins edit questions" on public.form_questions
  for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "Admins delete questions" on public.form_questions
  for delete to authenticated using ((select public.is_admin()));
create policy "Current company only" on public.form_questions
  as restrictive for all to authenticated
  using (company_id = (select public.current_company_id()))
  with check (company_id = (select public.current_company_id()));

-- Answers are written only through submit_registration().
create policy "See own answers or managers see all" on public.form_answers
  for select to authenticated using (user_id = (select auth.uid()) or (select public.is_manager()));
create policy "Current company only" on public.form_answers
  as restrictive for all to authenticated
  using (company_id = (select public.current_company_id()));

grant select, insert, update, delete on public.form_questions to authenticated;
grant select on public.form_answers to authenticated;
revoke all on public.form_questions, public.form_answers from anon;

-- Saves my answers for the current company's form and marks it complete.
-- p_answers: { "<question id>": "answer", ... }
create or replace function public.submit_registration(p_answers jsonb)
returns void
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid     uuid := (select auth.uid());
  v_company uuid := public.current_company_id();
  v_was     timestamptz;
  v_name    text;
  q         public.form_questions;
  v         text;
begin
  if not public.is_company_member(v_company) then
    raise exception 'You are not part of this company';
  end if;

  for q in select * from public.form_questions where company_id = v_company and active order by position loop
    v := nullif(trim(coalesce(p_answers ->> q.id::text, '')), '');
    if v is null then
      if q.required then
        raise exception 'Please answer: %', q.label;
      end if;
    elsif q.field = 'number' and v !~ '^-?[0-9]+([.,][0-9]+)?$' then
      raise exception '"%" needs a number', q.label;
    elsif q.field = 'date' and v !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception '"%" needs a date', q.label;
    elsif q.field = 'yes_no' and v not in ('yes', 'no') then
      raise exception '"%" needs yes or no', q.label;
    elsif q.field = 'choice' and not (v = any (q.options)) then
      raise exception 'Choose one of the options for "%"', q.label;
    elsif q.field = 'email' and v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
      raise exception '"%" needs an email address', q.label;
    elsif q.field = 'photo' and split_part(v, '/', 1) <> v_uid::text then
      raise exception 'Upload the photo for "%" again', q.label;
    end if;

    if v is null then
      delete from public.form_answers where question_id = q.id and user_id = v_uid;
    else
      insert into public.form_answers (question_id, user_id, company_id, value, updated_at)
      values (q.id, v_uid, v_company, v, now())
      on conflict (question_id, user_id) do update set value = excluded.value, updated_at = now();
    end if;
  end loop;

  select form_completed_at into v_was from public.company_members where company_id = v_company and user_id = v_uid;
  update public.company_members set form_completed_at = now() where company_id = v_company and user_id = v_uid;

  if v_was is null then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(v_company, 'registration', 'Registration form completed',
      coalesce(nullif(v_name, ''), 'Someone') || ' filled in the registration form. See it in Employees.', 'employees');
  end if;
end;
$$;

revoke execute on function public.submit_registration(jsonb) from public, anon;
grant execute on function public.submit_registration(jsonb) to authenticated;

-- my_companies() also tells whether my registration form is still to do.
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

-- Managers can see registration photos/documents of people in their company
-- (the existing photo rule already lets managers see the photo bucket).

alter publication supabase_realtime add table public.form_questions;

-- The registration link (…/?join=CODE) shows "Join <company name>" before
-- the person has an account. Only the name is revealed, and only for a valid code.
create or replace function public.company_for_join_code(p_code text)
returns table (name text, form_questions integer)
language sql stable security definer
set search_path = ''
as $$
  select c.name, (select count(*)::int from public.form_questions q where q.company_id = c.id and q.active)
  from public.companies c
  where c.join_code = upper(trim(p_code)) and length(trim(p_code)) >= 6;
$$;
revoke execute on function public.company_for_join_code(text) from public;
grant execute on function public.company_for_join_code(text) to anon, authenticated;

commit;
