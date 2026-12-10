-- =============================================================================
-- Salaires des employés : direction seule, prorata de la période, date d'effet
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(16);

\ir helpers/fixtures.psql

update public.company_settings set go_live_on = null;
-- 3 100 € par mois, puis 6 200 € à partir du 16 mars 2025
insert into public.employee_salaries (profile_id, monthly_cost, starts_on) values
  ('00000000-0000-0000-0000-0000000000a1', 3100, '2025-01-01'),
  ('00000000-0000-0000-0000-0000000000a1', 6200, '2025-03-16');

-- Réception et technicien : ni lecture, ni écriture, ni calcul -----------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is_empty('select 1 from public.employee_salaries', 'la réception ne voit aucun salaire');
select throws_ok(
  $$insert into public.employee_salaries (profile_id, monthly_cost, starts_on)
    values ('00000000-0000-0000-0000-0000000000e1', 1, '2025-01-01')$$,
  '42501', null, 'la réception ne saisit pas de salaire');
select throws_ok($$select * from public.technician_salaries('2025-01-01', '2025-02-01')$$, '42501', null,
                 'la réception n''a pas le calcul');
reset role;
update public.profiles set role = 'accountant' where id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is_empty('select 1 from public.employee_salaries', 'le comptable ne voit aucun salaire');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is_empty('select 1 from public.employee_salaries', 'l''employé ne voit pas son salaire');
select throws_ok($$select * from public.technician_salaries()$$, '42501', null,
                 'le technicien n''a pas le calcul');
reset role;
select pg_temp.act_as_anon();
select throws_ok('select 1 from public.employee_salaries', '42501', null, 'rien pour un visiteur');
reset role;

-- Direction : montants ---------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
create function pg_temp.alice(p_from date, p_to date) returns numeric language sql as $$
  select salary_cost from public.technician_salaries(p_from, p_to)
  where technician_id = '10000000-0000-0000-0000-0000000000a1'
$$;
select is(pg_temp.alice('2025-01-01', '2025-02-01'), 3100.00, 'un mois entier coûte le salaire du mois');
select is(pg_temp.alice('2025-02-01', '2025-03-01'), 3100.00, 'février aussi, en 28 jours');
select is(pg_temp.alice('2025-01-10', '2025-01-11'), 100.00, 'un jour : 1/31 du mois');
select is(pg_temp.alice('2025-03-01', '2025-04-01'), 4700.00,
          'augmentation en cours de mois : 15 jours à l''ancien salaire, 16 au nouveau');
select is(pg_temp.alice(public.paris_date(now()) + 1, public.paris_date(now()) + 30), 0.00,
          'les jours à venir ne comptent pas');
select results_eq(
  $$select salary_cost, counted_from, complete from public.technician_salaries('2024-12-01', '2025-02-01')
    where technician_id = '10000000-0000-0000-0000-0000000000a1'$$,
  $$values (3100.00, '2025-01-01'::date, false)$$,
  'période commencée avant le premier salaire : signalée');
select ok((select complete from public.technician_salaries('2025-01-01', '2025-02-01')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'), 'période couverte');
select is_empty(
  $$select 1 from public.technician_salaries('2025-01-01', '2025-02-01')
    where technician_id = '10000000-0000-0000-0000-0000000000b1'$$,
  'sans salaire saisi : rien, pas de marge calculée');

-- Mise en service : les salaires d'avant ne comptent pas, comme leurs factures
update public.company_settings set go_live_on = '2025-01-12';
select is(pg_temp.alice('2025-01-01', '2025-02-01'), 2000.00, 'compté à partir de la mise en service');

select * from finish();
rollback;
