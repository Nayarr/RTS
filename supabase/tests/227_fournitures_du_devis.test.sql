-- =============================================================================
-- « Fournitures et recyclage » : la facture reprend la ligne du devis accepté, et reste modifiable
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 15;

-- Lignes de fournitures d'une facture
create function pg_temp.supplies(p_invoice_id uuid)
returns table (description text, unit_price numeric, quantity numeric, discount_percent numeric, vat_rate numeric, net_ht numeric)
language sql as $$
  select description, unit_price, quantity, discount_percent, vat_rate, net_ht
  from public.invoice_lines where invoice_id = p_invoice_id and line_type = 'consumable' order by position;
$$;
grant execute on function pg_temp.supplies(uuid) to authenticated;

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at)
select ('50000000-0000-0000-0000-00000000213' || n)::uuid, 'OR9213' || n, '30000000-0000-0000-0000-000000000001',
       '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'in_progress', now()
from generate_series(1, 5) n;
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price)
select ('50000000-0000-0000-0000-00000000213' || n)::uuid, 'done', 1, 'labor', 'Freins', 2, 1, 90
from generate_series(1, 5) n;
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- ------------------------------------------------------------ Devis libre accepté à 50 €
select id as q1 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q1', 'planned', 1, 'labor', 'Vidange', 2, 80, 20);
update public.quote_lines set unit_price = 50, quantity = 2, discount_percent = 10, vat_rate = 10
where quote_id = :'q1' and line_type = 'consumable';
select public.set_quote_response(:'q1', 'accepted');
select public.create_repair_order_from_quote(:'q1') as r1 \gset
select is((select count(*)::int from public.ro_lines where repair_order_id = :'r1' and description like 'Fournitures%'), 0,
          'OR du devis : toujours pas de fournitures pour le technicien');
select public.build_invoice_draft(array[:'r1']::uuid[]) as i1 \gset
select results_eq(
  format($$ select * from pg_temp.supplies(%L) $$, :'i1'),
  $$ values ('Fournitures et recyclage', 50.00::numeric, 2.00::numeric, 10.00::numeric, 10.00::numeric, 90.00::numeric) $$,
  'Devis accepté : prix, quantité, remise et TVA du devis, une seule ligne');
select is((select description from public.invoice_lines where invoice_id = :'i1' order by position desc limit 1),
          'Fournitures et recyclage', 'La ligne reste en dernier');

-- ------------------------------------------------------------ Brouillon modifiable après le devis
select lives_ok(format($$ update public.invoice_lines set discount_percent = 50, unit_price = 40
                          where invoice_id = %L and line_type = 'consumable' $$, :'i1'),
                'Ristourne et prix modifiables sur les fournitures');
select lives_ok(format($$ update public.invoice_lines set discount_percent = 25
                          where invoice_id = %L and line_type = 'labor' $$, :'i1'),
                'Ristourne possible sur les travaux du devis');
select is((select total_ht from public.v_invoice_totals where invoice_id = :'i1'), 160.00::numeric,
          'Total après ristournes : 120 € de travaux et 40 € de fournitures');
select is(public.build_invoice_draft(array[:'r1']::uuid[]), :'i1'::uuid, 'Brouillon rouvert : le même');
select is((select net_ht from pg_temp.supplies(:'i1')), 40.00::numeric, 'Brouillon rouvert : ristourne gardée');
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'Facture émise avec ses ristournes');
select is((select total_ht from public.invoices where id = :'i1'), 160.00::numeric, 'Total émis : celui du brouillon modifié');

-- ------------------------------------------------------------ Ligne retirée du devis
select id as q2 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q2', 'planned', 1, 'labor', 'Vidange', 1, 80, 20);
delete from public.quote_lines where quote_id = :'q2' and line_type = 'consumable';
select public.set_quote_response(:'q2', 'accepted');
select public.create_repair_order_from_quote(:'q2') as r2 \gset
select public.build_invoice_draft(array[:'r2']::uuid[]) as i2 \gset
select is_empty(format($$ select * from pg_temp.supplies(%L) $$, :'i2'), 'Ligne retirée du devis accepté : aucune sur la facture');

-- ------------------------------------------------------------ Sans devis accepté : montant des Réglages
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002131']::uuid[]) as i3 \gset
select is((select unit_price from pg_temp.supplies(:'i3')), 15.00::numeric, 'Sans devis : montant des Réglages');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002132') as q4 \gset
update public.quote_lines set unit_price = 50 where quote_id = :'q4' and line_type = 'consumable';
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002132']::uuid[]) as i4 \gset
select is((select unit_price from pg_temp.supplies(:'i4')), 15.00::numeric, 'Devis pas encore accepté : montant des Réglages');

-- ------------------------------------------------------------ Devis fait depuis un OR
select public.set_quote_response(:'q4', 'accepted');
select public.rebuild_invoice_draft(:'i4', array['50000000-0000-0000-0000-000000002132']::uuid[]) as i5 \gset
select is((select unit_price from pg_temp.supplies(:'i5')), 50.00::numeric, 'Brouillon refait après l''accord : montant du devis');
select public.create_repair_order_from_quote(:'q4') as r4 \gset
select public.build_invoice_draft(array[:'r4']::uuid[]) as i6 \gset
select is_empty(format($$ select * from pg_temp.supplies(%L) $$, :'i6'),
                'Fournitures déjà sur la facture de l''OR d''origine : pas facturées deux fois');
delete from public.invoices where id in (:'i5', :'i6');
select public.build_invoice_draft(array[:'r4']::uuid[]) as i7 \gset
select is((select unit_price from pg_temp.supplies(:'i7')), 50.00::numeric, 'OR créé depuis le devis : montant du devis');

-- ------------------------------------------------------------ Facture groupée
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002133') as q5 \gset
update public.quote_lines set unit_price = 30 where quote_id = :'q5' and line_type = 'consumable';
select public.set_quote_response(:'q5', 'accepted');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002134') as q6 \gset
update public.quote_lines set unit_price = 50 where quote_id = :'q6' and line_type = 'consumable';
select public.set_quote_response(:'q6', 'accepted');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002133', '50000000-0000-0000-0000-000000002134',
                                        '50000000-0000-0000-0000-000000002135']::uuid[]) as g \gset
select results_eq(
  format($$ select repair_order_id, unit_price from public.invoice_lines
            where invoice_id = %L and line_type = 'consumable' order by position $$, :'g'),
  $$ values ('50000000-0000-0000-0000-000000002133'::uuid, 30.00::numeric),
            ('50000000-0000-0000-0000-000000002134'::uuid, 50.00) $$,
  'Facture groupée : la ligne de chaque devis, sous son OR, sans celle des Réglages');

-- ------------------------------------------------------------ Devis complémentaire
reset role;
set local session_replication_role = replica;
insert into public.quotes (id, client_id, vehicle_id, vehicle_type, status, number, parent_quote_id, complement_repair_order_id)
values ('70000000-0000-0000-0000-000000002131', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'accepted', 'DV92131-1', :'q4', :'r4');
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate, client_decision) values
  ('70000000-0000-0000-0000-000000002131', 'planned', 1000, 'consumable', 'Fournitures et recyclage', 1, 12, 20, null),
  ('70000000-0000-0000-0000-000000002131', 'planned', 1001, 'consumable', 'Fournitures refusées', 1, 99, 20, 'refused');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.rebuild_invoice_draft(:'i7', array[:'r4']::uuid[]) as i8 \gset
select results_eq(format($$ select unit_price from pg_temp.supplies(%L) $$, :'i8'), $$ values (50.00::numeric), (12.00) $$,
                  'Devis complémentaire accepté : sa ligne s''ajoute, pas celle refusée');

-- ------------------------------------------------------------ Consommables de l'OR
reset role;
insert into public.consumables (id, name, unit, sale_price, purchase_price, stock_qty, category)
values ('90000000-0000-0000-0000-000000002131', 'Huile du test', 'L', 10, 4, 50, 'fluid');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
insert into public.ro_consumables (repair_order_id, consumable_id, quantity)
values (:'r4', '90000000-0000-0000-0000-000000002131', 3);
select public.rebuild_invoice_draft(:'i8', array[:'r4']::uuid[]) as i9 \gset
select is((select count(*)::int from public.invoice_lines where invoice_id = :'i9' and source_ro_consumable_id is not null), 1,
          'Consommables notés sur l''OR : toujours facturés à part');

reset role;
select is(has_function_privilege('authenticated', 'public.accepted_quotes_billed_by(uuid)', 'execute')
          or has_function_privilege('authenticated', 'public.apply_quote_supplies(uuid, uuid[])', 'execute'), false,
          'Fonctions internes : pas d''accès par l''API');

select * from finish();
rollback;
