-- Prise de rendez-vous en ligne : aucun créneau les jours fériés (l'atelier est fermé).
-- La page publique et l'enregistrement de la demande passent tous les deux par cette fonction :
-- un créneau férié n'est plus proposé, et il est refusé si la page était déjà ouverte.
create or replace function public.booking_free_slots(p_from date, p_days integer default 21)
returns table (slot_date date, slot_time time)
language sql
stable
security definer
set search_path = ''
as $$
  with settings as (
    select workday_start, workday_end, lunch_start, lunch_end, friday_lunch_start from public.app_settings
  ),
  capacity as (
    select greatest(count(*), 1) as seats
    from public.technicians where is_active and not exclude_from_planning
  ),
  days as (
    select d::date as day
    from generate_series(p_from, p_from + (p_days - 1), interval '1 day') d
    where extract(isodow from d) between 1 and 5
      and not public.is_public_holiday(d::date)
  ),
  slots as (
    select day, (s.workday_start + make_interval(hours => h))::time as at
    from days, settings s, generate_series(0, 12) h
    where (s.workday_start + make_interval(hours => h + 1))::time <= s.workday_end
  )
  select sl.day, sl.at
  from slots sl, settings s, capacity c
  where not (sl.at < s.lunch_end
             and sl.at + interval '1 hour' > case when extract(isodow from sl.day) = 5 then s.friday_lunch_start else s.lunch_start end)
    and (select count(*) from public.appointments a
         where a.scheduled_date = sl.day and a.status in ('planned', 'requested')
           and a.start_time < sl.at + interval '1 hour'
           and coalesce(a.end_time, a.start_time + interval '1 hour') > sl.at) < c.seats
  order by sl.day, sl.at;
$$;
