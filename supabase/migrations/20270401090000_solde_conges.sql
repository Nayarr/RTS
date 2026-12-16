-- =============================================================================
-- Solde de congés payés par employé
--
--   - chaque fiche acquiert des jours de congé à la fin de chaque mois (2,5 j par défaut,
--     réglable par employé dans sa fiche) ;
--   - la direction saisit le solde à la main (solde de départ ou correction) quand elle veut :
--     le solde saisi vaut « au soir » de sa date, le calcul repart de là ;
--   - un congé payé validé retire ses jours du solde, seulement les jours travaillés de la fiche
--     (technician_scheduled : ni dimanche, ni jour férié, ni jour non coché, ni semaine d'école d'un
--     alternant, ni lundi de repos) : journée 1 j ; matin ou après-midi des Réglages 0,5 j ; quelques
--     heures = heures divisées par la journée des Réglages (8 h, 7,5 h le vendredi, samedi réglé à part) ;
--   - l'historique garde chaque solde saisi et chaque changement d'acquisition mensuelle
--     (lecture seule, jamais supprimé).
-- =============================================================================

alter table public.technicians
  add column leave_days_per_month numeric(4,2) not null default 2.5
    check (leave_days_per_month >= 0 and leave_days_per_month <= 10);
comment on column public.technicians.leave_days_per_month is
  'Jours de congés payés acquis à la fin de chaque mois (2,5 par défaut).';

create type public.leave_balance_event_kind as enum ('balance', 'rate');

create table public.leave_balance_events (
  id              uuid primary key default gen_random_uuid(),
  technician_id   uuid not null references public.technicians (id) on delete cascade,
  kind            public.leave_balance_event_kind not null,
  effective_on    date not null,
  -- Solde saisi (balance) ou nouvelle acquisition mensuelle (rate), en jours
  value           numeric(6,2) not null check (value between -999 and 999),
  -- Acquisition mensuelle d'avant le changement (rate)
  previous_value  numeric(6,2),
  comment         text,
  created_by      uuid references public.profiles (id) on delete set null default auth.uid(),
  created_at      timestamptz not null default now(),
  constraint leave_balance_events_rate_check check (kind = 'balance' or (value >= 0 and previous_value is not null))
);
comment on table public.leave_balance_events is
  'Historique du solde de congés : soldes saisis par la direction, changements d''acquisition mensuelle.';
create index leave_balance_events_technician_idx
  on public.leave_balance_events (technician_id, kind, effective_on desc, created_at desc);

alter table public.leave_balance_events enable row level security;
create policy leave_balance_events_select on public.leave_balance_events for select to authenticated
  using (public.can_read_accounting());
-- Aucune écriture directe : set_leave_balance et le déclencheur de la fiche.
revoke insert, update, delete, truncate on public.leave_balance_events from anon, authenticated;

-- Changement d'acquisition mensuelle : gardé dans l'historique, appliqué à partir de la fin du mois en cours.
create function public.log_leave_rate_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.leave_balance_events (technician_id, kind, effective_on, value, previous_value)
  values (new.id, 'rate', public.paris_date(now()), new.leave_days_per_month, old.leave_days_per_month);
  return new;
end;
$$;
revoke execute on function public.log_leave_rate_change() from public, anon, authenticated;

create trigger technicians_log_leave_rate
  after update of leave_days_per_month on public.technicians
  for each row when (old.leave_days_per_month is distinct from new.leave_days_per_month)
  execute function public.log_leave_rate_change();

-- Jours retirés du solde par un jour de congé : 1 ; jour non travaillé de la fiche 0 ; matin ou
-- après-midi des Réglages 0,5 ; quelques heures : heures / journée des Réglages (au plus 1).
create function public.leave_day_value(p_technician_id uuid, p_day date, p_start time, p_end time)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when not coalesce(public.technician_scheduled(p_technician_id, p_day), false) then 0
    when p_start is null or p_end is null then 1
    -- Matin : jusqu'à la pause (celle du vendredi aussi le vendredi), après-midi : de la fin de pause au soir
    when (p_start = s.workday_start
          and (p_end = s.lunch_start or (extract(isodow from p_day) = 5 and p_end = s.friday_lunch_start)))
      or (p_start = s.lunch_end and p_end = s.workday_end) then 0.5
    else least(1, round((extract(epoch from p_end - p_start) / 3600
                         / nullif(case extract(isodow from p_day)
                                    when 5 then s.friday_hours
                                    when 6 then s.saturday_hours
                                    else s.daily_hours end, 0))::numeric, 2))
  end
  from public.app_settings s;
$$;
revoke execute on function public.leave_day_value(uuid, date, time, time) from public, anon;
grant execute on function public.leave_day_value(uuid, date, time, time) to authenticated;

-- Acquisition mensuelle en vigueur à une date (historique des changements, sinon la fiche).
create function public.leave_rate_at(p_technician_id uuid, p_on date)
returns numeric
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(
    (select e.value from public.leave_balance_events e
     where e.technician_id = p_technician_id and e.kind = 'rate' and e.effective_on <= p_on
     order by e.effective_on desc, e.created_at desc limit 1),
    (select e.previous_value from public.leave_balance_events e
     where e.technician_id = p_technician_id and e.kind = 'rate' and e.effective_on > p_on
     order by e.effective_on, e.created_at limit 1),
    (select t.leave_days_per_month from public.technicians t where t.id = p_technician_id));
$$;
revoke execute on function public.leave_rate_at(uuid, date) from public, anon;
grant execute on function public.leave_rate_at(uuid, date) to authenticated;

-- Historique du solde d'un employé : solde saisi, acquisitions de fin de mois jusqu'à p_to,
-- congés payés validés après le dernier solde saisi (tous, à venir compris), changements d'acquisition.
-- Le solde courant de chaque ligne suit l'ordre chronologique ; avant le premier solde saisi : rien.
create function public.leave_balance_ledger(p_technician_id uuid, p_to date default null)
returns table (
  on_date       date,
  kind          text,
  days          numeric,
  balance       numeric,
  leave_id      uuid,
  ends_on       date,
  start_time    time,
  end_time      time,
  comment       text,
  author        text,
  created_at    timestamptz
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_to date := coalesce(p_to, public.paris_date(now()));
  v_ref public.leave_balance_events;
begin
  perform public.assert_accounting_read();
  select * into v_ref from public.leave_balance_events e
  where e.technician_id = p_technician_id and e.kind = 'balance'
  order by e.effective_on desc, e.created_at desc limit 1;

  return query
  with moves as (
    -- Soldes saisis (tous, pour l'historique ; seul le dernier sert au calcul)
    select e.effective_on as on_date, e.effective_on as eff_date, 'balance'::text as kind, e.value as days,
           null::uuid as leave_id, null::date as ends_on, null::time as start_time, null::time as end_time,
           e.comment, p.full_name as author, e.created_at, (e.id = v_ref.id) as is_ref, 0 as sort_key
    from public.leave_balance_events e
    left join public.profiles p on p.id = e.created_by
    where e.technician_id = p_technician_id and e.kind = 'balance'
    union all
    select e.effective_on, e.effective_on, 'rate', e.value, null, null, null, null,
           'Acquisition passée de ' || replace(trim_scale(e.previous_value)::text, '.', ',') || ' à '
             || replace(trim_scale(e.value)::text, '.', ',') || ' j par mois',
           p.full_name, e.created_at, false, 1
    from public.leave_balance_events e
    left join public.profiles p on p.id = e.created_by
    where e.technician_id = p_technician_id and e.kind = 'rate'
    union all
    -- Acquisition à chaque fin de mois après le solde saisi
    select m.month_end, m.month_end, 'accrual', public.leave_rate_at(p_technician_id, m.month_end), null, null, null,
           null, null, null, null, false, 2
    from (select (d + interval '1 month - 1 day')::date as month_end
          from generate_series(date_trunc('month', v_ref.effective_on), date_trunc('month', v_to), interval '1 month') d)
         m
    where v_ref.id is not null and m.month_end > v_ref.effective_on and m.month_end <= v_to
    union all
    -- Congés payés validés (à venir compris) : seulement les jours après le solde saisi
    select l.starts_on, greatest(l.starts_on, v_ref.effective_on + 1), 'leave',
           -sum(public.leave_day_value(l.technician_id, d::date, l.start_time, l.end_time)), l.id, l.ends_on,
           l.start_time, l.end_time, l.comment, null, l.created_at, false, 3
    from public.leave_requests l
    cross join generate_series(l.starts_on, l.ends_on, interval '1 day') d
    where l.technician_id = p_technician_id and l.leave_type = 'paid_leave' and l.status = 'approved'
      and not l.is_deleted and v_ref.id is not null and d::date > v_ref.effective_on
    group by l.id
  ),
  running as (
    select m.*,
           sum(case when m.kind in ('accrual', 'leave') then m.days else 0 end)
             over (order by m.eff_date, m.sort_key, m.created_at rows between unbounded preceding and current row)
             as moved
    from moves m
  )
  -- Solde après la ligne : le dernier solde saisi, plus les acquisitions, moins les congés qui le suivent
  select r.on_date, r.kind, r.days,
         case when r.is_ref or (r.kind in ('accrual', 'leave')) then v_ref.value + r.moved end,
         r.leave_id, r.ends_on, r.start_time, r.end_time, r.comment, r.author, r.created_at
  from running r
  order by r.eff_date desc, r.sort_key desc, r.created_at desc nulls last;
end;
$$;
revoke execute on function public.leave_balance_ledger(uuid, date) from public, anon;
grant execute on function public.leave_balance_ledger(uuid, date) to authenticated;

-- Soldes de toutes les fiches actives à une date (vue direction, relevé d'heures) :
--   balance  = dernier solde saisi au plus tard ce jour + acquisitions des fins de mois jusqu'à ce jour
--              - congés payés validés jusqu'à ce jour ;
--   upcoming = jours de congés payés validés après ce jour (déjà posés, pas encore pris).
-- Sans solde saisi : balance vide.
create function public.leave_balances(p_at date default null)
returns table (
  technician_id         uuid,
  leave_days_per_month  numeric,
  reference_on          date,
  reference_balance     numeric,
  accrued               numeric,
  taken                 numeric,
  upcoming              numeric,
  balance               numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_at date := coalesce(p_at, public.paris_date(now()));
begin
  perform public.assert_accounting_read();
  return query
  with refs as (
    select t.id as technician_id, t.leave_days_per_month, r.effective_on, r.value
    from public.technicians t
    left join lateral (
      select e.effective_on, e.value from public.leave_balance_events e
      where e.technician_id = t.id and e.kind = 'balance' and e.effective_on <= v_at
      order by e.effective_on desc, e.created_at desc limit 1) r on true
    where t.is_active
  ),
  accrued as (
    select r.technician_id, sum(public.leave_rate_at(r.technician_id, (d + interval '1 month - 1 day')::date)) as days
    from refs r
    cross join generate_series(date_trunc('month', r.effective_on), date_trunc('month', v_at), interval '1 month') d
    where r.effective_on is not null
      and (d + interval '1 month - 1 day')::date > r.effective_on
      and (d + interval '1 month - 1 day')::date <= v_at
    group by r.technician_id
  ),
  leaves as (
    select r.technician_id,
           sum(public.leave_day_value(l.technician_id, d::date, l.start_time, l.end_time)) filter (where d::date <= v_at) as taken,
           sum(public.leave_day_value(l.technician_id, d::date, l.start_time, l.end_time)) filter (where d::date > v_at) as upcoming
    from refs r
    join public.leave_requests l
      on l.technician_id = r.technician_id and l.leave_type = 'paid_leave' and l.status = 'approved'
         and not l.is_deleted and l.ends_on > r.effective_on
    cross join generate_series(greatest(l.starts_on, r.effective_on + 1), l.ends_on, interval '1 day') d
    group by r.technician_id
  )
  select r.technician_id, r.leave_days_per_month, r.effective_on, r.value,
         case when r.effective_on is not null then coalesce(a.days, 0) end,
         case when r.effective_on is not null then coalesce(l.taken, 0) end,
         case when r.effective_on is not null then coalesce(l.upcoming, 0) end,
         r.value + coalesce(a.days, 0) - coalesce(l.taken, 0)
  from refs r
  left join accrued a on a.technician_id = r.technician_id
  left join leaves l on l.technician_id = r.technician_id;
end;
$$;
revoke execute on function public.leave_balances(date) from public, anon;
grant execute on function public.leave_balances(date) to authenticated;

-- Solde saisi à la main par la direction (solde de départ ou correction), gardé dans l'historique.
create function public.set_leave_balance(
  p_technician_id uuid,
  p_balance numeric,
  p_effective_on date default null,
  p_comment text default null
)
returns public.leave_balance_events
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.leave_balance_events;
begin
  perform public.assert_direction();
  if not exists (select 1 from public.technicians where id = p_technician_id) then
    raise exception 'Employé introuvable' using errcode = 'P0002';
  end if;
  if p_balance is null or p_balance < -999 or p_balance > 999 or p_balance * 100 <> trunc(p_balance * 100) then
    raise exception 'Solde invalide : un nombre de jours, deux décimales au plus' using errcode = '22023';
  end if;
  insert into public.leave_balance_events (technician_id, kind, effective_on, value, comment)
  values (p_technician_id, 'balance', coalesce(p_effective_on, public.paris_date(now())), p_balance,
          nullif(btrim(p_comment), ''))
  returning * into v_event;
  return v_event;
end;
$$;
revoke execute on function public.set_leave_balance(uuid, numeric, date, text) from public, anon;
grant execute on function public.set_leave_balance(uuid, numeric, date, text) to authenticated;
