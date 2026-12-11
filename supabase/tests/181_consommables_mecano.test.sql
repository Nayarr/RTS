-- =============================================================================
-- Consommables notés par le mécano : stock, jamais bloquant, sans prix, liste de la direction
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

\ir helpers/fixtures.psql

insert into public.consumables (id, name, unit, sale_price, purchase_price, stock_qty, category) values
  ('90000000-0000-0000-0000-000000000001', 'Test huile', 'L', 8, 4, 10, 'fluid'),
  ('90000000-0000-0000-0000-000000000002', 'Test ampoule', 'u', 5, 2, 0, 'other'),
  ('90000000-0000-0000-0000-000000000003', 'Test caché', 'L', 5, 2, 0, 'fluid');
update public.consumables set workshop_visible = false where id = '90000000-0000-0000-0000-000000000003';
insert into public.repair_orders (id, vehicle_id, requested_work, technician_id) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Entretien', '10000000-0000-0000-0000-0000000000a1');
-- Ajout du bureau
insert into public.ro_consumables (id, repair_order_id, consumable_id, quantity, created_by) values
  ('95000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001',
   '90000000-0000-0000-0000-000000000001', 1, '00000000-0000-0000-0000-0000000000e1');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- Alice, technicienne de l'OR
select results_eq($$ select name, unit, category from public.workshop_consumables() where name like 'Test%' $$,
  $$ values ('Test huile'::text, 'L'::text, 'fluid'::text), ('Test ampoule', 'u', 'other') $$,
  'Liste du mécano : fluides puis ampoules, sans le produit caché');
select is((select count(*) from public.consumables), 0::bigint, 'Le mécano ne lit ni prix ni stock');

select lives_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 32, '90000000-0000-0000-0000-000000000001') $$,
  'Plus que la cuve : déclaration acceptée');
select lives_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 2, '90000000-0000-0000-0000-000000000002') $$,
  'Stock à zéro : déclaration acceptée');
select lives_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 1, null, 'Fusible 10 A') $$,
  'Produit hors liste écrit à la main');
select throws_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 1, '90000000-0000-0000-0000-000000000003') $$,
  'P0002', null, 'Produit caché refusé');
select throws_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 0, null, 'Fusible') $$,
  '22023', null, 'Quantité obligatoire');
select is((select count(*) from public.tech_order_consumables('50000000-0000-0000-0000-000000000001')), 4::bigint,
  'Tous les consommables de l''OR, ajout du bureau compris');
select throws_ok($$ select public.tech_remove_consumable('50000000-0000-0000-0000-000000000001', '95000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'L''ajout du bureau ne se retire pas');
select is((select status from public.repair_orders where id = '50000000-0000-0000-0000-000000000001'),
  'in_progress'::public.repair_order_status, 'L''OR passe « En cours »');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000b1');  -- Bruno, autre technicien
select throws_ok($$ select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 1, '90000000-0000-0000-0000-000000000001') $$,
  '42501', null, 'Un autre technicien ne peut rien ajouter');
select is_empty($$ select * from public.tech_order_consumables('50000000-0000-0000-0000-000000000001') $$,
  'Un autre technicien ne lit pas les consommables');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select is((select stock_qty from public.consumables where id = '90000000-0000-0000-0000-000000000001'), -23::numeric,
  'Stock décompté, négatif (10 - 1 - 32)');
select is((select unit_sale_price from public.ro_consumables where consumable_id = '90000000-0000-0000-0000-000000000002'), 5::numeric,
  'Prix de vente repris du catalogue pour la facture');
select is((select label from public.ro_free_consumables where repair_order_id = '50000000-0000-0000-0000-000000000001'), 'Fusible 10 A',
  'Le bureau lit le produit hors liste');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select public.tech_remove_consumable('50000000-0000-0000-0000-000000000001', id)
from public.tech_order_consumables('50000000-0000-0000-0000-000000000001') where is_mine;
select is((select count(*) from public.tech_order_consumables('50000000-0000-0000-0000-000000000001')), 1::bigint,
  'Le mécano retire ce qu''il a noté');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is((select stock_qty from public.consumables where id = '90000000-0000-0000-0000-000000000001'), 9::numeric,
  'Le stock revient');

select * from finish();
rollback;
