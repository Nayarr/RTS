-- =============================================================================
-- Mes congés : la réception, le comptable et un alternant demandent un congé pour eux-mêmes, la
-- direction décide ; personne ne demande pour un autre ni ne valide sa propre demande.
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr'),
  ('00000000-0000-0000-0000-0000000000f2', 'accueil@test.fr'),
  ('00000000-0000-0000-0000-0000000000f3', 'alternant@test.fr');
insert into public.profiles (id, email, full_name, role) values
  ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Nicolas', 'accountant'),
  ('00000000-0000-0000-0000-0000000000f2', 'accueil@test.fr', 'Accueil', 'reception'),
  ('00000000-0000-0000-0000-0000000000f3', 'alternant@test.fr', 'Alternant', 'technician');
insert into public.technicians (id, profile_id, display_name, work_days, alternance) values
  ('10000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f1', 'Nicolas', '{1,2,3,4,5}', null),
  ('10000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f2', 'Accueil', '{1,2,3,4,5}', null),
  ('10000000-0000-0000-0000-0000000000f3', '00000000-0000-0000-0000-0000000000f3', 'Alternant', '{1,2,3,4,5}', 'A');

create function pg_temp.ask(p_account text) returns text language plpgsql as $$
begin
  perform pg_temp.act_as(('00000000-0000-0000-0000-0000000000' || p_account)::uuid);
  return (public.save_leave_request('paid_leave', '2027-03-08', '2027-03-09')).status::text;
end;
$$;

select is(pg_temp.ask('f1'), 'requested', 'Le comptable demande un congé : en attente');
select is(pg_temp.ask('f2'), 'requested', 'La réception demande un congé : en attente');
select is(pg_temp.ask('f3'), 'requested', 'Un alternant demande un congé : en attente');

select is((select string_agg(technician_id::text, ',') from public.leave_requests where not is_deleted),
          '10000000-0000-0000-0000-0000000000f3', 'L''alternant ne lit que sa demande');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');
select is(public.current_technician_id(), '10000000-0000-0000-0000-0000000000f2'::uuid,
          'La réception retrouve sa fiche (filtre de « Mes congés »)');
select throws_ok(
  $$ select public.save_leave_request('paid_leave', '2027-04-05', '2027-04-06', null,
                                      '10000000-0000-0000-0000-0000000000f1') $$,
  '42501', null, 'La réception ne demande pas pour un autre');
select throws_ok(
  $$ select public.decide_leave_request(
       (select id from public.leave_requests where technician_id = '10000000-0000-0000-0000-0000000000f2'), true) $$,
  '42501', null, 'La réception ne valide pas sa propre demande');
select throws_ok(
  $$ select public.delete_leave_request(
       (select id from public.leave_requests where technician_id = '10000000-0000-0000-0000-0000000000f1')) $$,
  '42501', null, 'La réception n''annule pas la demande d''un autre');
select lives_ok(
  $$ select public.delete_leave_request(
       (select id from public.leave_requests where technician_id = '10000000-0000-0000-0000-0000000000f2')) $$,
  'La réception annule sa demande en attente');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select is(public.current_technician_id(), '10000000-0000-0000-0000-0000000000f1'::uuid,
          'Le comptable retrouve sa fiche');
select throws_ok(
  $$ select public.decide_leave_request(
       (select id from public.leave_requests where technician_id = '10000000-0000-0000-0000-0000000000f1'), true) $$,
  '42501', null, 'Le comptable ne valide pas sa propre demande');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((public.decide_leave_request(
            (select id from public.leave_requests
             where technician_id = '10000000-0000-0000-0000-0000000000f1'), true)).status::text,
          'approved', 'La direction valide la demande du comptable');
select is((public.decide_leave_request(
            (select id from public.leave_requests
             where technician_id = '10000000-0000-0000-0000-0000000000f3'), false)).status::text,
          'rejected', 'La direction refuse celle de l''alternant');

select * from finish();
rollback;
