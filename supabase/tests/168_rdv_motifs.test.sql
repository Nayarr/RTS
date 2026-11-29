-- =============================================================================
-- Rendez-vous : plusieurs motifs et une note pour le technicien
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(11);

\ir helpers/fixtures.psql

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

-- Motifs saisis une ligne chacun : espaces et lignes vides retirés ; note enregistrée
select (public.save_appointment('Transports Nouveaux', 'zz-998-zz', 'pl', '2026-12-02', '09:00', '11:00',
                                e' Vidange \n\n  Contrôle freinage \r\n', '10000000-0000-0000-0000-0000000000a1',
                                p_technician_note => '  Clés au bureau  ')).id as appt_id \gset
select results_eq(
  format($$ select reason, technician_note from public.appointments where id = %L $$, :'appt_id'),
  $$ values (e'Vidange\nContrôle freinage', 'Clés au bureau') $$,
  'Motifs nettoyés (un par ligne), note sans espaces autour');
select is((select technician_note from public.v_appointments_overview where id = :'appt_id'),
          'Clés au bureau', 'Note lisible dans la vue des rendez-vous');

-- Modification : note changée, puis retirée ; sans note passée, elle est effacée comme le motif
select public.save_appointment('Transports Nouveaux', 'ZZ-998-ZZ', 'pl', '2026-12-02', '09:00', '11:00',
                               e'Vidange\nContrôle freinage\nPneus', '10000000-0000-0000-0000-0000000000a1',
                               p_id => :'appt_id', p_technician_note => 'Client attend sur place');
select results_eq(
  format($$ select reason, technician_note from public.appointments where id = %L $$, :'appt_id'),
  $$ values (e'Vidange\nContrôle freinage\nPneus', 'Client attend sur place') $$,
  'Motif ajouté et note modifiée');
select public.save_appointment('Transports Nouveaux', 'ZZ-998-ZZ', 'pl', '2026-12-02', '09:00', '11:00',
                               e'Vidange\nContrôle freinage', '10000000-0000-0000-0000-0000000000a1',
                               p_id => :'appt_id', p_technician_note => '   ');
select is((select technician_note from public.appointments where id = :'appt_id'), null,
          'Note vide : retirée');
select public.save_appointment('Transports Nouveaux', 'ZZ-998-ZZ', 'pl', '2026-12-02', '09:00', '11:00',
                               e'Vidange\nContrôle freinage', '10000000-0000-0000-0000-0000000000a1',
                               p_id => :'appt_id', p_technician_note => 'Clés au bureau');

-- Liste vide : pas de motif
select is(public.clean_task_lines(e' \n \r\n'), null, 'Aucun motif : null');

-- Création de l'OR : chaque motif devient une tâche, la note devient la note pour le technicien
select public.create_repair_order_from_appointment(:'appt_id') as ro_id \gset
select results_eq(
  format($$ select requested_work, technician_note from public.repair_orders where id = %L $$, :'ro_id'),
  $$ values (e'Vidange\nContrôle freinage', 'Clés au bureau') $$,
  'OR : motifs en tâches à faire, note reprise');
select results_eq(
  format($$ select description from public.ro_lines where repair_order_id = %L and kind = 'done'
            order by position $$, :'ro_id'),
  $$ values ('Vidange'), ('Contrôle freinage') $$,
  'Une ligne de travaux effectués par motif');

-- Ancien rendez-vous à motif unique et sans note : un seul motif, OR sans note
select (public.save_appointment('Transports Nouveaux', 'ZZ-998-ZZ', 'pl', '2026-12-03', '14:00', null,
                                'Vidange + freins')).id as old_id \gset
select public.create_repair_order_from_appointment(:'old_id') as old_ro \gset
select results_eq(
  format($$ select requested_work, technician_note from public.repair_orders where id = %L $$, :'old_ro'),
  $$ values ('Vidange + freins', null::text) $$,
  'Motif unique : une tâche, pas de note');

-- Note trop longue refusée
select throws_ok(
  format($$ select public.save_appointment('X', '', 'pl', '2026-12-04', '09:00', null, 'Vidange', null,
                                            p_technician_note => %L) $$, repeat('a', 2001)),
  '23514', null, 'Note limitée à 2 000 caractères');

-- Droits inchangés : le technicien ne prend pas de rendez-vous, l'anonyme non plus
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select throws_ok($$ select public.save_appointment('X', '', 'pl', '2026-12-04', '09:00') $$,
                 '42501', null, 'Le technicien ne prend pas de rendez-vous');
select pg_temp.act_as_anon();
select throws_ok($$ select public.save_appointment('X', '', 'pl', '2026-12-04', '09:00') $$,
                 '42501', null, 'L''anonyme ne prend pas de rendez-vous');

select * from finish();
rollback;
