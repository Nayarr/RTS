-- =============================================================================
-- Salaires des employés : marge par employé dans Pilotage › Performance
-- =============================================================================
-- Marge d'un employé = son CA net (main d'œuvre + marge des ventes − coût des SAV) − son salaire.
-- Le salaire est le coût complet par mois pour l'entreprise (charges comprises), avec sa date d'effet :
-- une augmentation ne change pas les marges passées. Table à part du compte : le bureau lit les
-- comptes (profiles), les salaires ne sont lus et écrits que par la direction.

create table public.employee_salaries (
  id            uuid primary key default gen_random_uuid(),
  profile_id    uuid not null references public.profiles (id) on delete cascade,
  monthly_cost  numeric(10,2) not null check (monthly_cost >= 0),
  starts_on     date not null,
  created_by    uuid default auth.uid() references public.profiles (id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (profile_id, starts_on)
);
create index employee_salaries_created_by_idx on public.employee_salaries (created_by);

comment on table public.employee_salaries is
  'Coût mensuel complet d''un employé, à partir d''une date. Réservé à la direction.';

alter table public.employee_salaries enable row level security;
create policy employee_salaries_direction on public.employee_salaries for all to authenticated
  using (public.is_direction()) with check (public.is_direction());

revoke all on public.employee_salaries from anon;
grant select, insert, update, delete on public.employee_salaries to authenticated;

-- Salaire de chaque technicien sur une période (p_to exclu), au prorata des jours du mois : un mois
-- entier coûte exactement le salaire du mois. Jamais de jour à venir, ni d'avant la mise en service
-- (leurs factures ne comptent pas non plus). counted_from : premier jour compté ; complete : faux si la
-- période commence avant le premier salaire saisi.
create function public.technician_salaries(p_from date default null, p_to date default null)
returns table (technician_id uuid, salary_cost numeric, counted_from date, complete boolean)
language plpgsql
stable
set search_path = ''
as $$
declare
  v_today date := public.paris_date(now());
  v_live date := case when isfinite(public.go_live_at()) then public.paris_date(public.go_live_at()) end;
  v_from date := greatest(p_from, v_live);
  v_last date := least(p_to - 1, v_today);
begin
  if not public.is_direction() then
    raise exception 'Accès refusé : réservé à la direction' using errcode = '42501';
  end if;

  return query
  with steps as (
    select s.profile_id, s.monthly_cost, s.starts_on,
           lead(s.starts_on) over (partition by s.profile_id order by s.starts_on) - 1 as ends_on
    from public.employee_salaries s
  ),
  days as (
    select t.id as tech_id, d.day::date as day,
           st.monthly_cost / extract(day from date_trunc('month', d.day) + interval '1 month' - interval '1 day')
             as cost
    from public.technicians t
    join steps st on st.profile_id = t.profile_id
    cross join lateral generate_series(
      greatest(st.starts_on, v_from)::timestamp, least(st.ends_on, v_last)::timestamp, interval '1 day') d(day)
  ),
  firsts as (
    select t.id as tech_id, min(s.starts_on) as first_on
    from public.technicians t join public.employee_salaries s on s.profile_id = t.profile_id
    group by t.id
  )
  select f.tech_id, round(coalesce(sum(d.cost), 0), 2), min(d.day),
         v_from is not null and f.first_on <= v_from
  from firsts f
  left join days d on d.tech_id = f.tech_id
  group by f.tech_id, f.first_on;
end;
$$;

revoke execute on function public.technician_salaries(date, date) from public, anon;
grant execute on function public.technician_salaries(date, date) to authenticated;
