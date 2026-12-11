-- =============================================================================
-- Recherche : société au nom de 3 lettres, noyée parmi les noms qui les contiennent
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(5);

\ir helpers/fixtures.psql

set local session_replication_role = replica;
-- Dix noms qui contiennent « zqw » et passent avant par ordre alphabétique
insert into public.clients (id, name)
select gen_random_uuid(), 'AA' || i || 'zqw transports' from generate_series(1, 10) i;
insert into public.clients (id, name) values
  ('21000000-0000-0000-0000-000000000001', 'ZQW'),
  ('21000000-0000-0000-0000-000000000002', 'ZQW Levage'),
  ('21000000-0000-0000-0000-000000000003', 'Garage ZQW');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');

select public.global_search('zqw') as r \gset
select is(:'r'::jsonb #>> '{clients,0,name}', 'ZQW', 'Le nom exact sort en premier');
select is(:'r'::jsonb #>> '{clients,1,name}', 'ZQW Levage', 'Puis le nom qui commence par la saisie');
select is(:'r'::jsonb #>> '{clients,2,name}', 'Garage ZQW', 'Puis celui dont un mot commence par elle');
select is(jsonb_array_length(:'r'::jsonb -> 'clients'), 8, 'Toujours huit clients au plus');
select ok(not (:'r'::jsonb #> '{clients,0}') ? 'rank', 'Le rang ne sort pas de la fonction');

select * from finish();
rollback;
