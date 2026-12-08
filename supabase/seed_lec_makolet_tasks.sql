-- LEC Makolet: start-of-shift temperature checks (11 units).
-- Every employee gets them the moment they clock in, Monday–Friday, due within 30 minutes.
-- Each one needs the temperature typed in (°F) AND a photo of the thermometer.
-- Managers get an alert if a freezer is above 10°F or a refrigerator above 45°F.
-- Safe to run twice: a task that already exists (same title) is skipped.

do $$
declare
  v_company uuid;
  v_added   int := 0;
  u         record;
begin
  select id into v_company from public.companies where name ilike 'LEC Makolet%' limit 1;
  if v_company is null then
    raise exception 'Company "LEC Makolet" not found';
  end if;

  for u in
    select * from (values
      (1, 'Freezer 1', 10),
      (2, 'Freezer 2', 10),
      (3, 'Refrigerator 3', 45),
      (4, 'Refrigerator 4', 45),
      (5, 'Refrigerator 5', 45),
      (6, 'Refrigerator 6', 45),
      (7, 'Freezer 7', 10),
      (8, 'Freezer 8', 10),
      (9, 'Freezer 9', 10),
      (10, 'Freezer 10', 10),
      (11, 'Freezer 11', 10)
    ) as x(ord, title, max_f)
  loop
    if not exists (select 1 from public.tasks
                   where company_id = v_company and title = u.title) then
      insert into public.tasks (
        company_id, title, instructions,
        response_type, unit, number_max,
        require_photo, photo_label,
        assign_all, completion, only_on_shift,
        repeat, due_minutes, days_of_week, active, created_at)
      values (
        v_company, u.title,
        'Read the thermometer in ' || u.title || ', type the temperature in °F, and take a photo of the thermometer. '
          || 'It should be ' || u.max_f || '°F or colder.',
        'number', '°F', u.max_f,
        true, 'Photo of the thermometer',
        true, 'each', true,
        'clock_in', 30, '{1,2,3,4,5}', true,
        now() + make_interval(secs => u.ord));  -- keeps them in list order
      v_added := v_added + 1;
    end if;
  end loop;

  raise notice 'Added % task(s) to LEC Makolet', v_added;
end $$;

select title, unit, number_max as alert_above, require_photo, repeat, due_minutes, days_of_week
from public.tasks t
join public.companies c on c.id = t.company_id
where c.name ilike 'LEC Makolet%'
order by t.created_at;
