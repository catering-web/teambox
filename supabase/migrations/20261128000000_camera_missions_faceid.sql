-- =====================================================================
-- Camera missions + Face ID required at clock in/out.
--
--   * A task can require a photo AND an answer (e.g. "Photo of the patient"
--     + "Temperature"). Where the task was completed is saved too.
--   * Clocking in/out needs a Face ID / fingerprint check from the last
--     5 minutes. Admins can turn this off for the company; managers can
--     excuse individual people (e.g. a phone without Face ID).
--
-- How to apply: SQL Editor -> New query -> paste this whole file -> Run.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Camera missions
-- ---------------------------------------------------------------------

alter table public.tasks
  add column require_photo boolean not null default false,
  add column photo_label   text check (char_length(photo_label) <= 100);

alter table public.task_occurrences
  add column response_lat        double precision,
  add column response_lng        double precision,
  add column response_accuracy_m real;

drop function public.complete_task(uuid, numeric, text, text);

create function public.complete_task(
  p_occurrence_id uuid,
  p_number numeric default null,
  p_text text default null,
  p_photo_path text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy_m real default null
) returns public.task_occurrences
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid  uuid := (select auth.uid());
  v_occ  public.task_occurrences;
  v_task public.tasks;
  v_out  boolean := false;
  v_name text;
begin
  select * into v_occ from public.task_occurrences where id = p_occurrence_id for update;
  if v_occ.id is null then
    raise exception 'Task not found';
  end if;
  if v_occ.completed_at is not null then
    raise exception 'This task was already done';
  end if;
  select * into v_task from public.tasks where id = v_occ.task_id;

  if not public.is_active_user()
     or not (v_occ.user_id = v_uid or (v_occ.user_id is null and public.is_task_assignee(v_task.id, v_uid))) then
    raise exception 'This task is not assigned to you';
  end if;

  -- Photo: required for photo tasks and for camera missions.
  if v_task.response_type = 'photo' or v_task.require_photo then
    if p_photo_path is null or split_part(p_photo_path, '/', 1) <> v_uid::text then
      raise exception 'Take a photo';
    end if;
  else
    p_photo_path := null;
  end if;

  if v_task.response_type = 'number' then
    if p_number is null then
      raise exception 'Enter a number';
    end if;
    v_out := (v_task.number_min is not null and p_number < v_task.number_min)
          or (v_task.number_max is not null and p_number > v_task.number_max);
  elsif v_task.response_type = 'text' then
    if nullif(trim(p_text), '') is null then
      raise exception 'Type an answer';
    end if;
  end if;

  update public.task_occurrences
  set completed_at = now(),
      completed_by = v_uid,
      response_number = case when v_task.response_type = 'number' then p_number end,
      response_text = case when v_task.response_type = 'text' then nullif(trim(p_text), '') end,
      response_photo = p_photo_path,
      response_lat = p_lat,
      response_lng = p_lng,
      response_accuracy_m = p_accuracy_m,
      out_of_range = v_out
  where id = v_occ.id
  returning * into v_occ;

  if v_out then
    select full_name into v_name from public.profiles where id = v_uid;
    perform public.notify_managers(
      'task_out_of_range',
      'Out of range: ' || v_task.title,
      format('%s recorded %s%s (allowed %s to %s%s).',
             coalesce(nullif(v_name, ''), 'Someone'), p_number, coalesce(' ' || v_task.unit, ''),
             coalesce(v_task.number_min::text, 'any'), coalesce(v_task.number_max::text, 'any'),
             coalesce(' ' || v_task.unit, '')),
      'tasks');
  end if;

  return v_occ;
end;
$$;

revoke execute on function public.complete_task(uuid, numeric, text, text, double precision, double precision, real)
  from public, anon;
grant execute on function public.complete_task(uuid, numeric, text, text, double precision, double precision, real)
  to authenticated;

-- ---------------------------------------------------------------------
-- Face ID / fingerprint required to clock in and out
-- ---------------------------------------------------------------------

alter table public.company_settings
  add column require_face_id boolean not null default true;
grant update (require_face_id) on public.company_settings to authenticated;

-- Managers can excuse a person (only managers may update profiles).
alter table public.profiles
  add column face_id_exempt boolean not null default false;
grant update (face_id_exempt) on public.profiles to authenticated;

-- True when the signed-in person confirmed with a passkey (Face ID /
-- fingerprint) in the last 5 minutes. Supabase records each sign-in method
-- with a time in the login token; passwords, email links etc. don't count.
create or replace function public.has_recent_face_id()
returns boolean
language sql stable
set search_path = ''
as $$
  select exists (
    select 1
    from jsonb_array_elements(
           case when jsonb_typeof((select auth.jwt()) -> 'amr') = 'array'
                then (select auth.jwt()) -> 'amr' else '[]'::jsonb end) e
    where jsonb_typeof(e) = 'object'
      and (e ->> 'method') not in ('password', 'otp', 'oauth', 'totp', 'mfa/totp', 'mfa/phone',
                                   'mfa/recovery_code', 'anonymous', 'sso/saml', 'magiclink',
                                   'web3', 'oauth_provider/authorization_code', 'email/signup',
                                   'invite', 'recovery', 'email_change', 'token_refresh')
      and (e ->> 'timestamp')::numeric > extract(epoch from now()) - 300
  );
$$;
grant execute on function public.has_recent_face_id() to authenticated;

-- Checked whenever someone clocks THEMSELVES in or out. Automatic and
-- manager clock-outs are not affected.
create or replace function public.require_face_id_for_clock()
returns trigger
language plpgsql security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null or v_uid <> new.user_id then
    return new;
  end if;
  if tg_op = 'UPDATE' and not (old.clock_out_at is null and new.clock_out_at is not null) then
    return new;
  end if;
  if not coalesce((select require_face_id from public.company_settings where id = 1), false) then
    return new;
  end if;
  if coalesce((select face_id_exempt from public.profiles where id = v_uid), false) then
    return new;
  end if;
  if not public.has_recent_face_id() then
    raise exception 'Confirm with Face ID or fingerprint first, then try again.'
      using hint = 'face_id_required';
  end if;
  return new;
end;
$$;

create trigger time_entries_require_face_id
  before insert or update of clock_out_at on public.time_entries
  for each row execute function public.require_face_id_for_clock();
