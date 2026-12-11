-- =============================================================================
-- Agent Direction : historique des pannes (recherche dans les OR passés)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

\ir helpers/fixtures.psql

update public.vehicles set brand = 'Volvo', model = 'FH' where id = '30000000-0000-0000-0000-000000000001';
update public.vehicles set brand = 'Krone' where id = '30000000-0000-0000-0000-000000000002';

insert into public.repair_orders (id, vehicle_id, client_id, vehicle_type, requested_work, technician_id, created_at) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   'pl', 'Le chauffeur signale une perte de puissance', '10000000-0000-0000-0000-0000000000a1', '2026-03-02 09:00+01'),
  ('50000000-0000-0000-0000-000000000002', '30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001',
   'remorque', 'Fuite d''air sur le circuit', '10000000-0000-0000-0000-0000000000b1', '2026-04-02 09:00+02'),
  ('50000000-0000-0000-0000-000000000003', '30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001',
   'pl', 'Vidange', '10000000-0000-0000-0000-0000000000b1', '2026-05-02 09:00+02');
select set_config('rts.system', 'on', true);
insert into public.ro_lines (repair_order_id, kind, position, line_type, description) values
  ('50000000-0000-0000-0000-000000000001', 'done', 50, 'labor', 'Remplacement de la vanne EGR encrassée'),
  ('50000000-0000-0000-0000-000000000001', 'done', 51, 'part', 'Vanne EGR Wabtec');
select set_config('rts.system', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');

create temp table trouve as select public.search_repair_history('vannes EGR') as r;
select is((select r -> 'ordres' -> 0 ->> 'immatriculation' from trouve), 'AB-123-CD', 'trouvé par les travaux faits, au pluriel');
select is((select (r ->> 'nombre')::int from trouve), 1, 'un seul OR');
select is((select (r ->> 'tous_les_mots')::int from trouve), 1, 'les deux mots y sont');
select ok((select r -> 'ordres' -> 0 -> 'travaux_faits' ? 'Remplacement de la vanne EGR encrassée' from trouve), 'travaux rendus');
select is((select r -> 'ordres' -> 0 -> 'pieces' from trouve), '["Vanne EGR Wabtec"]'::jsonb, 'pièces à part');
select is((select r -> 'ordres' -> 0 ->> 'date' from trouve), '2026-03-02', 'date du passage');

select is((public.search_repair_history('FUITE air', null, 'EF-456-GH') ->> 'nombre')::int, 1, 'trouvé par la demande, sans tenir compte des majuscules');
select is((public.search_repair_history('encrassee', null, 'AB-123-CD') ->> 'nombre')::int, 1, 'sans tenir compte des accents');
select is((public.search_repair_history('EGR', 'krone') ->> 'nombre')::int, 0, 'marque respectée');
select is((public.search_repair_history('vidange', null, 'ab 123 cd') ->> 'nombre')::int, 1, 'un seul véhicule, plaque dictée');
select is(public.search_repair_history('') ->> 'nombre', '0', 'rien à chercher : aucun OR, pas tous');

-- Règles d'accès des OR gardées
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((public.search_repair_history('fuite air') ->> 'nombre')::int, 0, 'technicien : pas l''OR d''un autre');
reset role;
select pg_temp.act_as_anon();
select throws_ok($$select public.search_repair_history('fuite')$$, '42501', null, 'visiteur : refusé');

select * from finish();
rollback;
