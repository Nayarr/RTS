-- =============================================================================
-- Consommables hors facture : dÃ©comptÃ©s du stock, jamais sur le brouillon de facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 15;
insert into public.consumables (id, name, unit, sale_price, purchase_price, stock_qty, category) values
  ('90000000-0000-0000-0000-000000000001', 'Test huile', 'L', 8, 4, 50, 'fluid'),
  ('90000000-0000-0000-0000-000000000002', 'Test ampoule', 'u', 5, 2, 10, 'other');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- rÃ©ception
insert into public.repair_orders (id, vehicle_id, requested_work, technician_id) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Vidange',
   '10000000-0000-0000-0000-0000000000a1');
insert into public.ro_lines (repair_order_id, kind, line_type, description, estimated_hours) values
  ('50000000-0000-0000-0000-000000000001', 'done', 'labor', 'Vidange moteur', 1);
-- Ajout du bureau
insert into public.ro_consumables (repair_order_id, consumable_id, quantity) values
  ('50000000-0000-0000-0000-000000000001', '90000000-0000-0000-0000-000000000001', 10);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- mÃ©cano de l'OR
select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 30, '90000000-0000-0000-0000-000000000001');
select public.tech_add_consumable('50000000-0000-0000-0000-000000000001', 2, '90000000-0000-0000-0000-000000000002');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select is((select stock_qty from public.consumables where id = '90000000-0000-0000-0000-000000000001'), 10::numeric,
  'Huile dÃ©comptÃ©e du stock (50 - 10 - 30)');
select is((select stock_qty from public.consumables where id = '90000000-0000-0000-0000-000000000002'), 8::numeric,
  'Ampoules dÃ©comptÃ©es du stock');

select public.build_invoice_draft(array['50000000-0000-0000-0000-000000000001'::uuid]) as draft \gset
select is((select count(*) from public.invoice_lines where invoice_id = :'draft' and source_ro_consumable_id is not null),
  3::bigint, 'Chaque consommable de l''OR est sur la facture (bureau et mécano)');
select is((select sum(unit_price * quantity) from public.invoice_lines
            where invoice_id = :'draft' and source_ro_consumable_id is not null), 330::numeric,
  'Au prix de vente : huile 40 L x 8 + ampoules 2 x 5');
select is((select count(*) from public.invoice_lines where invoice_id = :'draft' and description = 'Fournitures et recyclage'),
  1::bigint, 'Le forfait « Fournitures et recyclage » reste à part');
select is((select total_ht from public.v_invoices_overview where id = :'draft'), 435.00::numeric,
  'Total HT : main d''œuvre 90 + fournitures 15 + consommables 330');
select is((select count(*) from public.ro_consumables where repair_order_id = '50000000-0000-0000-0000-000000000001'), 3::bigint,
  'Les consommables restent notÃ©s sur l''OR');

select * from finish();
rollback;
