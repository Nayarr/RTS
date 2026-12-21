-- =============================================================================
-- Heures déclarées comptées le jour de leur saisie, pas le jour de création de la ligne
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset
select public.paris_date(now()) - 1 as yesterday \gset

-- OR venu d'un devis hier : deux tâches créées vides, à la transformation
insert into public.repair_orders (id, vehicle_id, client_id, requested_work, technician_id, mileage)
values ('50000000-0000-0000-0000-000000000188', '30000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000001', 'Rideau', '10000000-0000-0000-0000-0000000000a1', 1000);
set local session_replication_role = replica;
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, created_at, updated_at) values
  ('60000000-0000-0000-0000-00000000188a', '50000000-0000-0000-0000-000000000188', 'done', 'labor', 'Sections',
   (:'yesterday'::date + time '16:49') at time zone 'Europe/Paris', (:'yesterday'::date + time '16:49') at time zone 'Europe/Paris'),
  ('60000000-0000-0000-0000-00000000188b', '50000000-0000-0000-0000-000000000188', 'done', 'labor', 'Charnières',
   (:'yesterday'::date + time '16:49') at time zone 'Europe/Paris', (:'yesterday'::date + time '16:49') at time zone 'Europe/Paris');
set local session_replication_role = origin;

-- Aujourd'hui, Alice saisit ses heures réelles et ajoute une tâche
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
update public.ro_lines set estimated_hours = 1 where id = '60000000-0000-0000-0000-00000000188a';
select throws_ok($$ update public.ro_lines set estimated_hours = 3, hours_declared_at = now() - interval '3 days'
                    where id = '60000000-0000-0000-0000-00000000188b' $$,
                 null, null, 'Le technicien ne choisit pas le jour de sa saisie');
update public.ro_lines set estimated_hours = 3 where id = '60000000-0000-0000-0000-00000000188b';
insert into public.ro_lines (repair_order_id, kind, line_type, description, estimated_hours)
values ('50000000-0000-0000-0000-000000000188', 'done', 'labor', 'Ajout', 2);
reset role;

select is((select count(*)::int from public.ro_lines
           where repair_order_id = '50000000-0000-0000-0000-000000000188'
             and public.paris_date(hours_declared_at) = :'today'::date), 3,
          'Heures saisies aujourd''hui : les trois tâches datées d''aujourd''hui');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.workshop_workload(:'today', :'today') -> 'technicians' as techs \gset
select is((select (t ->> 'declared_hours')::numeric from jsonb_array_elements(:'techs'::jsonb) t
           where t ->> 'technician_id' = '10000000-0000-0000-0000-0000000000a1'),
          6::numeric, 'Charge d''aujourd''hui : les 6 h déclarées, tâches du devis comprises');
select public.workshop_workload(:'yesterday', :'yesterday') -> 'technicians' as techs \gset
select is((select (t ->> 'declared_hours')::numeric from jsonb_array_elements(:'techs'::jsonb) t
           where t ->> 'technician_id' = '10000000-0000-0000-0000-0000000000a1'),
          0::numeric, 'Charge d''hier : rien, les lignes n''avaient pas d''heures');

select public.workshop_workload_detail('10000000-0000-0000-0000-0000000000a1', :'today', :'today') as detail \gset
-- Même heure de saisie pour les trois (une seule transaction) : l'ordre n'est pas comparé
select bag_eq(
  format($$ select d ->> 'day', (d ->> 'hours')::numeric from jsonb_array_elements(%L::jsonb -> 'declared') d $$, :'detail'),
  format($$ values (%L, 1::numeric), (%L, 3::numeric), (%L, 2::numeric) $$, :'today', :'today', :'today'),
  'Détail des heures : les trois tâches au jour de saisie');

-- Le bureau corrige un libellé : la date ne bouge pas ; il change les heures : elle suit
update public.ro_lines set hours_declared_at = (:'yesterday'::date + time '18:00') at time zone 'Europe/Paris'
 where id = '60000000-0000-0000-0000-00000000188a';
select is((select public.paris_date(hours_declared_at) from public.ro_lines
           where id = '60000000-0000-0000-0000-00000000188a'), :'today'::date,
          'Date de saisie jamais changée à la main');
reset role;
-- Saisie d'hier simulée, puis correction du libellé par le bureau
set local session_replication_role = replica;
update public.ro_lines set hours_declared_at = (:'yesterday'::date + time '18:00') at time zone 'Europe/Paris'
 where id = '60000000-0000-0000-0000-00000000188b';
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
update public.ro_lines set description = 'Sections du rideau' where id = '60000000-0000-0000-0000-00000000188b';
select is((select public.paris_date(hours_declared_at) from public.ro_lines
           where id = '60000000-0000-0000-0000-00000000188b'), :'yesterday'::date,
          'Libellé corrigé : date de saisie inchangée');
update public.ro_lines set estimated_hours = 4 where id = '60000000-0000-0000-0000-00000000188b';
select is((select public.paris_date(hours_declared_at) from public.ro_lines
           where id = '60000000-0000-0000-0000-00000000188b'), :'today'::date,
          'Heures changées : comptées le jour du changement');
update public.ro_lines set estimated_hours = 0 where id = '60000000-0000-0000-0000-00000000188b';
select is((select hours_declared_at from public.ro_lines where id = '60000000-0000-0000-0000-00000000188b'), null,
          'Heures remises à zéro : plus de date de saisie');
reset role;

select * from finish();
rollback;
