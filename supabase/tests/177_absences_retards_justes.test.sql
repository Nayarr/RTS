-- =============================================================================
-- Relevé d'heures : absences et retards comptés seulement quand ils en sont (dates fixes)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

select results_eq(
  $$ select d::date from generate_series('2026-01-01'::date, '2026-12-31', '1 day') d
     where public.is_public_holiday(d::date) order by 1 $$,
  $$ values ('2026-01-01'::date), ('2026-04-06'), ('2026-05-01'), ('2026-05-08'), ('2026-05-14'), ('2026-05-25'),
            ('2026-07-14'), ('2026-08-15'), ('2026-11-01'), ('2026-11-11'), ('2026-12-25') $$,
  'Les 11 jours fériés de 2026, Pâques compris');
select is(public.is_public_holiday('2027-03-29'), true, 'Lundi de Pâques 2027');

update public.app_settings set saturday_hours = 0, rest_reference_monday = null,
       expected_arrival = '09:00', late_tolerance = '09:05';
update public.technicians set created_at = '2026-01-05';
select is(public.technician_scheduled('10000000-0000-0000-0000-0000000000a1', '2026-11-11'), false,
          'Jour férié : pas un jour travaillé');

-- Alice badge à partir du 10 novembre, Bruno jamais
set local session_replication_role = replica;
insert into public.clock_events (technician_id, event_type, occurred_at, work_date, source) values
  ('10000000-0000-0000-0000-0000000000a1', 'in', '2026-11-10 09:30+01', '2026-11-10', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'in', '2026-11-11 14:00+01', '2026-11-11', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'in', '2026-11-14 14:00+01', '2026-11-14', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'in', '2026-11-16 14:00+01', '2026-11-16', 'kiosk');
insert into public.leave_requests (technician_id, leave_type, starts_on, ends_on, status) values
  ('10000000-0000-0000-0000-0000000000a1', 'paid_leave', '2026-11-16', '2026-11-16', 'approved');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select results_eq(
  $$ select day, scheduled and clock_required from public.technician_schedule('2026-11-09', '2026-11-12')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' order by day $$,
  $$ values ('2026-11-09'::date, false), ('2026-11-10', true), ('2026-11-11', false), ('2026-11-12', true) $$,
  'Absence possible à partir du premier badgeage, hors jour férié');
select results_eq(
  $$ select bool_or(scheduled), bool_or(clock_required) from public.technician_schedule('2026-11-09', '2026-11-12')
     where technician_id = '10000000-0000-0000-0000-0000000000b1' $$,
  $$ values (true, false) $$,
  'Jamais badgé : pas d''absence sans motif, les jours restent travaillés (congés comptés)');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select is((select late_minutes from public.v_daily_attendance where work_date = '2026-11-10'
           and technician_id = '10000000-0000-0000-0000-0000000000a1'), 30, 'Jour travaillé : 30 min de retard');
select is((select late_minutes from public.v_daily_attendance where work_date = '2026-11-11'
           and technician_id = '10000000-0000-0000-0000-0000000000a1'), 0, 'Férié : pas de retard');
select is((select late_minutes from public.v_daily_attendance where work_date = '2026-11-14'
           and technician_id = '10000000-0000-0000-0000-0000000000a1'), 0, 'Samedi fermé : pas de retard');
select is((select late_minutes from public.v_daily_attendance where work_date = '2026-11-16'
           and technician_id = '10000000-0000-0000-0000-0000000000a1'), 0, 'En congé : pas de retard');

select * from finish();
rollback;
