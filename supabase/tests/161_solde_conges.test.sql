-- =============================================================================
-- Solde de congés : solde saisi par la direction (historique), 2,5 j acquis à chaque fin de mois,
-- congés payés validés retirés les seuls jours travaillés de la fiche (dimanche, férié, jour non coché,
-- semaine d'école d'un alternant : 0), demi-journée = 0,5 j,
-- quelques heures au prorata de la journée, acquisition réglable par employé, accès.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(25);

\ir helpers/fixtures.psql

update public.app_settings
   set workday_start = '09:00', workday_end = '18:00', lunch_start = '13:00', lunch_end = '14:00',
       friday_lunch_start = '12:30', daily_hours = 8, friday_hours = 7.5, saturday_hours = 8;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr');
insert into public.profiles (id, email, full_name, role)
values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Comptable', 'accountant');

-- ---------------------------------------------------------------- Valeur d'un jour de congé
select results_eq(
  $$ select public.leave_day_value('10000000-0000-0000-0000-0000000000a1', d::date, s::time, e::time)
     from (values ('2026-10-05', null, null), ('2026-10-11', null, null), ('2026-10-05', '09:00', '13:00'),
                  ('2026-10-02', '09:00', '12:30'), ('2026-10-05', '14:00', '18:00'), ('2026-10-05', '10:00', '12:00'),
                  ('2026-10-02', '09:00', '13:00'), ('2026-10-02', '09:00', '10:30'), ('2026-10-10', '09:00', '11:00')) v(d, s, e) $$,
  $$ values (1::numeric), (0), (0.5), (0.5), (0.5), (0.25), (0.5), (0.2), (0.25) $$,
  'Journée 1 ; dimanche 0 ; matin, matin du vendredi, après-midi 0,5 ; heures au prorata (7,5 h le vendredi)');

-- ---------------------------------------------------------------- Congés d'Alice
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.save_leave_request('paid_leave', '2026-09-07', '2026-09-13', null, '10000000-0000-0000-0000-0000000000a1');
select public.save_leave_request('paid_leave', '2026-10-02', '2026-10-02', null, '10000000-0000-0000-0000-0000000000a1',
                                 '09:00', '12:30');
select public.save_leave_request('paid_leave', '2026-10-06', '2026-10-06', null, '10000000-0000-0000-0000-0000000000a1',
                                 '14:00', '18:00');
select public.save_leave_request('paid_leave', '2026-10-08', '2026-10-08', 'Rendez-vous',
                                 '10000000-0000-0000-0000-0000000000a1', '10:00', '12:00');
select public.save_leave_request('sick', '2026-10-12', '2026-10-13', null, '10000000-0000-0000-0000-0000000000a1');
select public.save_leave_request('paid_leave', '2026-12-21', '2026-12-24', null, '10000000-0000-0000-0000-0000000000a1');
-- Demande en attente : ne compte pas
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.save_leave_request('paid_leave', '2026-10-20', '2026-10-21');

-- ---------------------------------------------------------------- Sans solde saisi
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select balance from public.leave_balances('2026-10-31')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          null, 'Aucun solde saisi : pas de solde');
select is((select leave_days_per_month from public.leave_balances('2026-10-31')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          2.5::numeric, '2,5 j acquis par mois par défaut');

-- ---------------------------------------------------------------- Solde de départ
select is((public.set_leave_balance('10000000-0000-0000-0000-0000000000a1', 10, '2026-08-31', ' Reprise papier ')).comment,
          'Reprise papier', 'La direction saisit le solde de départ');
select results_eq(
  $$ select accrued, taken, upcoming, balance from public.leave_balances('2026-09-30')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values (2.5::numeric, 6::numeric, 5.25::numeric, 6.5::numeric) $$,
  'Fin septembre : 10 + 2,5 - 6 jours ouvrables (du lundi au dimanche)');
select results_eq(
  $$ select accrued, taken, upcoming, balance from public.leave_balances('2026-10-31')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values (5::numeric, 7.25::numeric, 4::numeric, 7.75::numeric) $$,
  'Fin octobre : demi-journées et heures retirées ; maladie et demande en attente ignorées ; décembre à venir');
select is((select balance from public.leave_balances('2026-10-30')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          5.25::numeric, 'Les 2,5 j d''octobre sont acquis le dernier jour du mois');
select is((select balance from public.leave_balances('2026-08-30')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          null, 'Avant la date du solde saisi : pas de solde');
select is((select balance from public.leave_balances('2026-10-31')
           where technician_id = '10000000-0000-0000-0000-0000000000b1'),
          null, 'Bruno sans solde saisi');

-- ---------------------------------------------------------------- Correction
select public.set_leave_balance('10000000-0000-0000-0000-0000000000a1', 3, '2026-10-05', 'Correction');
select results_eq(
  $$ select reference_on, reference_balance, balance from public.leave_balances('2026-10-31')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values ('2026-10-05'::date, 3::numeric, 4.75::numeric) $$,
  'Solde corrigé : le calcul repart du 5 octobre (congés d''avant déjà comptés)');
select is((select balance from public.leave_balances('2026-09-30')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          6.5::numeric, 'Un mois passé garde son solde');

select results_eq(
  $$ select kind, days, balance from public.leave_balance_ledger('10000000-0000-0000-0000-0000000000a1', '2026-10-31')
     where kind <> 'rate' $$,
  $$ values ('leave', -4::numeric, 0.75::numeric), ('accrual', 2.5, 4.75), ('leave', -0.25, 2.25),
            ('leave', -0.5, 2.5), ('balance', 3, 3), ('balance', 10, null) $$,
  'Historique : soldes saisis, acquisition, congés payés validés (à venir compris), solde après chaque ligne');
select results_eq(
  $$ select on_date, start_time, end_time, comment from public.leave_balance_ledger('10000000-0000-0000-0000-0000000000a1', '2026-10-31')
     where kind = 'leave' and start_time is not null $$,
  $$ values ('2026-10-08'::date, '10:00'::time, '12:00'::time, 'Rendez-vous'), ('2026-10-06', '14:00', '18:00', null) $$,
  'Congé de quelques heures : date et heures dans l''historique');
select is((select author from public.leave_balance_ledger('10000000-0000-0000-0000-0000000000a1', '2026-10-31')
           where kind = 'balance' and days = 3),
          'Direction', 'Auteur du solde saisi gardé');

-- ---------------------------------------------------------------- Acquisition réglable
update public.technicians set leave_days_per_month = 2.08 where id = '10000000-0000-0000-0000-0000000000a1';
reset role;  -- fonction interne, fermée à l'appli
select results_eq(
  $$ select public.leave_rate_at('10000000-0000-0000-0000-0000000000a1', public.paris_date(now()) - 1),
            public.leave_rate_at('10000000-0000-0000-0000-0000000000a1', public.paris_date(now())) $$,
  $$ values (2.5::numeric, 2.08::numeric) $$,
  'Nouvelle acquisition mensuelle à partir d''aujourd''hui, les mois passés gardent 2,5 j');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select comment from public.leave_balance_ledger('10000000-0000-0000-0000-0000000000a1') where kind = 'rate'),
          'Acquisition passée de 2,5 à 2,08 j par mois', 'Changement d''acquisition dans l''historique');
select is((select balance from public.leave_balances('2026-10-31')
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          4.75::numeric, 'Solde d''octobre inchangé par le nouveau réglage');

-- ---------------------------------------------------------------- Jours travaillés de la fiche
-- Bruno travaille du lundi au vendredi : le samedi et le 11 novembre (férié) ne coûtent rien.
update public.technicians set work_days = '{1,2,3,4,5}' where id = '10000000-0000-0000-0000-0000000000b1';
select results_eq(
  $$ select public.leave_day_value('10000000-0000-0000-0000-0000000000b1', d::date, null, null)
     from (values ('2026-11-10'), ('2026-11-11'), ('2026-11-14')) v(d) $$,
  $$ values (1::numeric), (0), (0) $$,
  'Jour travaillé 1 ; jour férié 0 ; samedi non coché dans la fiche 0');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.set_leave_balance('10000000-0000-0000-0000-0000000000b1', 0, '2026-10-31');
select public.save_leave_request('paid_leave', '2026-11-09', '2026-11-15', null, '10000000-0000-0000-0000-0000000000b1');
select results_eq(
  $$ select accrued, taken, balance from public.leave_balances('2026-11-30')
     where technician_id = '10000000-0000-0000-0000-0000000000b1' $$,
  $$ values (2.5::numeric, 4::numeric, -1.5::numeric) $$,
  'Semaine de congé avec un férié, sans samedi travaillé : 4 jours retirés');
-- Alternant semaine B (semaine A : celle du lundi de référence, ici le 16/11) : semaine d'école à 0
update public.technicians set alternance = 'B' where id = '10000000-0000-0000-0000-0000000000b1';
select results_eq(
  $$ select public.leave_day_value('10000000-0000-0000-0000-0000000000b1', d::date, null, null)
     from (values ('2026-11-10'), ('2026-11-17')) v(d) $$,
  $$ values (1::numeric), (0) $$,
  'Alternant : jour de sa semaine 1, jour de sa semaine d''école 0');

-- ---------------------------------------------------------------- Accès
select throws_ok($$ select public.set_leave_balance('10000000-0000-0000-0000-0000000000a1', 2.555) $$,
                 '22023', null, 'Deux décimales au plus');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select is((select count(*)::int from public.leave_balances() where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          1, 'Le comptable lit les soldes');
select throws_ok($$ select public.set_leave_balance('10000000-0000-0000-0000-0000000000a1', 1) $$,
                 '42501', null, 'Le comptable ne saisit pas de solde');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$ select * from public.leave_balances() $$, '42501', null, 'Le technicien ne lit pas les soldes');
select throws_ok(
  $$ insert into public.leave_balance_events (technician_id, kind, effective_on, value)
     values ('10000000-0000-0000-0000-0000000000a1', 'balance', '2026-11-01', 99) $$,
  '42501', null, 'Pas d''écriture directe dans l''historique');

select * from finish();
rollback;
