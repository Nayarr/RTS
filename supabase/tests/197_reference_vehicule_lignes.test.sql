-- =============================================================================
-- Fournisseur et référence véhicule gardés sur la ligne de pièce : devis, OR, facture, copies
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

insert into public.parts (id, designation, oem_ref, vehicle_ref) values
  ('60000000-0000-0000-0000-000000000197', 'Tambour', 'OE-TAMB-197', 'Renault T 480');

insert into public.quotes (id, client_id, vehicle_id, vehicle_type) values
  ('70000000-0000-0000-0000-000000000197', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'pl'),
  ('70000000-0000-0000-0000-000000000198', '20000000-0000-0000-0000-000000000001',
   '30000000-0000-0000-0000-000000000001', 'pl');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

-- Première pièce inconnue, deuxième connue avec son propre véhicule, troisième sans aucune référence
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, purchase_price,
                                supplier_id, oem_ref, vehicle_ref)
values
  ('70000000-0000-0000-0000-000000000197', 'planned', 0, 'part', 'Disque', 2, 156, 96,
   '40000000-0000-0000-0000-000000000001', 'OE-DISQUE-197', 'Volvo FH 500'),
  ('70000000-0000-0000-0000-000000000197', 'planned', 1, 'part', 'Tambour', 1, 200, 100,
   '40000000-0000-0000-0000-000000000001', 'OE-TAMB-197', 'Scania R450'),
  ('70000000-0000-0000-0000-000000000197', 'planned', 2, 'part', 'Vis', 1, 2, 1,
   '40000000-0000-0000-0000-000000000001', null, 'DAF XF');

prepare attendu as
  values ('Disque', 'Volvo FH 500', '40000000-0000-0000-0000-000000000001'::uuid),
         ('Tambour', 'Scania R450', '40000000-0000-0000-0000-000000000001'::uuid),
         ('Vis', 'DAF XF', '40000000-0000-0000-0000-000000000001'::uuid);

select public.duplicate_quote('70000000-0000-0000-0000-000000000197') as copie \gset
select results_eq(format($$ select description, vehicle_ref, supplier_id from public.quote_lines
                            where quote_id = %L order by position $$, :'copie'),
  'attendu', 'Devis dupliqué : fournisseur et véhicule repris');

select public.create_repair_order_from_quote('70000000-0000-0000-0000-000000000197') as ro \gset
select results_eq(format($$ select description, vehicle_ref, supplier_id from public.ro_lines
                            where repair_order_id = %L and line_type = 'part' order by position $$, :'ro'),
  'attendu', 'OR créé depuis le devis : fournisseur et véhicule repris');
select is((select vehicle_ref from public.parts where oem_ref = 'OE-DISQUE-197'), 'Volvo FH 500',
  'Pièce créée par l''OR : véhicule de la ligne gardé sur sa fiche');
select is((select vehicle_ref from public.parts where id = '60000000-0000-0000-0000-000000000197'), 'Renault T 480',
  'Pièce connue : son véhicule n''est pas remplacé');

select public.build_invoice_draft(array[:'ro'::uuid]) as facture \gset
select results_eq(format($$ select description, vehicle_ref, supplier_id from public.invoice_lines
                            where invoice_id = %L and line_type = 'part' order by position $$, :'facture'),
  'attendu', 'Facture : fournisseur et véhicule repris de l''OR');
select public.duplicate_invoice(:'facture') as facture_copie \gset
select results_eq(format($$ select description, vehicle_ref, supplier_id from public.invoice_lines
                            where invoice_id = %L and line_type = 'part' order by position $$, :'facture_copie'),
  'attendu', 'Facture dupliquée : fournisseur et véhicule repris');

-- Devis rattaché à un OR existant, puis devis préparé depuis cet OR
reset role;
insert into public.repair_orders (id, client_id, vehicle_id, requested_work)
values ('50000000-0000-0000-0000-000000000197', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'Freinage');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, supplier_id, vehicle_ref)
values ('70000000-0000-0000-0000-000000000198', 'planned', 0, 'part', 'Durite', 1, 20,
        '40000000-0000-0000-0000-000000000001', 'MAN TGX');
select lives_ok($$ select public.merge_quote_into_repair_order('70000000-0000-0000-0000-000000000198',
                                                               '50000000-0000-0000-0000-000000000197') $$,
  'Devis rattaché à un OR');
select is((select vehicle_ref from public.ro_lines
           where repair_order_id = '50000000-0000-0000-0000-000000000197' and line_type = 'part'), 'MAN TGX',
  'Devis rattaché : véhicule repris sur l''OR');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000000197') as devis_or \gset
select is((select vehicle_ref from public.quote_lines where quote_id = :'devis_or' and line_type = 'part'), 'MAN TGX',
  'Devis préparé depuis l''OR : véhicule repris');

select * from finish();
rollback;
