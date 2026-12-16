-- =============================================================================
-- Congés et absences : une fiche hors planning (comptable, réception) reçoit une absence saisie par la
-- direction, validée et décomptée du solde comme celle d'un technicien.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

\ir helpers/fixtures.psql

update public.app_settings set saturday_hours = 8;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr');
insert into public.profiles (id, email, full_name, role)
values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Nicolas', 'accountant');
insert into public.technicians (id, profile_id, display_name, work_days)
values ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f1', 'Nicolas', '{1,2,3,4,5}');

select is((select exclude_from_planning from public.technicians where id = '10000000-0000-0000-0000-0000000000f1'),
          true, 'La fiche du comptable est hors planning d''office');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select lives_ok(
  $$ select public.save_leave_request('paid_leave', '2026-12-07', '2026-12-08', null,
                                      '10000000-0000-0000-0000-0000000000f1') $$,
  'La direction saisit une absence pour le comptable');
select is((select status::text from public.leave_requests
           where technician_id = '10000000-0000-0000-0000-0000000000f1'),
          'approved', 'Absence saisie par la direction : validée');

select public.set_leave_balance('10000000-0000-0000-0000-0000000000f1', 10, '2026-11-30');
select is((select taken from public.leave_balances('2026-12-15')
           where technician_id = '10000000-0000-0000-0000-0000000000f1'),
          2::numeric, 'Les deux jours sont décomptés du solde du comptable');

-- Demande du comptable lui-même, validée par la direction
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select public.save_leave_request('paid_leave', '2026-12-21', '2026-12-21');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((public.decide_leave_request(
            (select id from public.leave_requests
             where technician_id = '10000000-0000-0000-0000-0000000000f1' and status = 'requested'), true)).status::text,
          'approved', 'La direction valide la demande du comptable');

select * from finish();
rollback;
