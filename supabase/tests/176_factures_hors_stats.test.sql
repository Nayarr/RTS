-- =============================================================================
-- Factures hors statistiques : direction seule, aucun indicateur, réversible
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

update public.company_settings set go_live_on = null, supplies_fee_ht = 0;
set local session_replication_role = replica;
-- F96001 (main d'œuvre 100 €, pièce 50 € achetée 20 €, avoir de 10 €) et F96002 (main d'œuvre 300 €)
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, technician_id, created_at) values
  ('56000000-0000-0000-0000-000000000001', 'OR96001', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Formation', '10000000-0000-0000-0000-0000000000a1', now() - interval '2 days'),
  ('56000000-0000-0000-0000-000000000002', 'OR96002', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Réel', '10000000-0000-0000-0000-0000000000a1', now() - interval '2 days');
insert into public.parts (id, designation) values ('76000000-0000-0000-0000-000000000001', 'Filtre de formation');
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('86000000-0000-0000-0000-000000000001', 'F96001', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now(), :'today'::date + 30, 150, 30, 180),
  ('86000000-0000-0000-0000-000000000002', 'F96002', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now(), :'today'::date + 30, 300, 60, 360);
insert into public.invoice_repair_orders (invoice_id, repair_order_id) values
  ('86000000-0000-0000-0000-000000000001', '56000000-0000-0000-0000-000000000001'),
  ('86000000-0000-0000-0000-000000000002', '56000000-0000-0000-0000-000000000002');
insert into public.invoice_lines (invoice_id, repair_order_id, line_type, description, unit_price, quantity, billed_hours, labor_category, vat_rate, part_id, purchase_price) values
  ('86000000-0000-0000-0000-000000000001', '56000000-0000-0000-0000-000000000001', 'labor', 'Formation', 100, 1, 1, 'pl', 20, null, null),
  ('86000000-0000-0000-0000-000000000001', '56000000-0000-0000-0000-000000000001', 'part', 'Filtre', 50, 1, null, null, 20, '76000000-0000-0000-0000-000000000001', 20),
  ('86000000-0000-0000-0000-000000000002', '56000000-0000-0000-0000-000000000002', 'labor', 'Réel', 300, 1, 3, 'pl', 20, null, null);
insert into public.payments (invoice_id, amount_ttc, method, paid_on) values
  ('86000000-0000-0000-0000-000000000001', 60, 'cash', :'today'::date);
insert into public.credit_notes (invoice_id, number, amount_ht, vat_rate, reason, issued_at) values
  ('86000000-0000-0000-0000-000000000001', 'AV96001', 10, 20, 'Geste', now());
-- 2 h badgées sur l'OR de formation, 3 h sur l'autre
insert into public.time_entries (technician_id, repair_order_id, started_at, ended_at) values
  ('10000000-0000-0000-0000-0000000000a1', '56000000-0000-0000-0000-000000000001', now() - interval '6 hours', now() - interval '4 hours'),
  ('10000000-0000-0000-0000-0000000000a1', '56000000-0000-0000-0000-000000000002', now() - interval '4 hours', now() - interval '1 hour');
set local session_replication_role = origin;

-- Chiffres relevés avant / pendant / après : les factures déjà en base s'annulent dans les écarts
create temp table mesures (etape text primary key, v jsonb);
grant all on mesures to authenticated;
create function pg_temp.mesurer(p_etape text) returns void language sql as $$
  insert into mesures select p_etape, jsonb_build_object(
    'perf', (select to_jsonb(p) from public.technician_performance(public.paris_date(now()) - 30, public.paris_date(now()) + 1) p
             where p.technician_id = '10000000-0000-0000-0000-0000000000a1'),
    'mo', (select sum(amount_ht) from public.labor_revenue_by_category(1)),
    'mois', (select to_jsonb(s) from public.monthly_statistics(1) s),
    'rapport', public.monthly_report(public.paris_date(now())) -> 'figures',
    'renta', (select sum(labor_ht + parts_ht) from public.profitability_report(null, null)
              where client_id = '20000000-0000-0000-0000-000000000001'),
    'piece', (select invoices_count from public.v_part_stats where id = '76000000-0000-0000-0000-000000000001'),
    'client', (select to_jsonb(c) from public.v_clients_overview c where c.id = '20000000-0000-0000-0000-000000000001'),
    'treso', public.treasury_overview() - 'payment_habits');
$$;
create function pg_temp.m(p_etape text, variadic p_path text[]) returns numeric language sql as $$
  select (v #>> p_path)::numeric from mesures where etape = p_etape
$$;

-- Réception et technicien : refusés ---------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok($$select public.set_invoice_stats_excluded('86000000-0000-0000-0000-000000000001', true)$$,
                 '42501', null, 'la réception ne sort pas une facture des stats');
select throws_ok($$update public.invoices set stats_excluded = true where id = '86000000-0000-0000-0000-000000000001'$$,
                 '42501', null, 'ni en écrivant dans la facture émise');
select throws_ok($$insert into public.invoices (client_id, stats_excluded) values ('20000000-0000-0000-0000-000000000001', true)$$,
                 '42501', null, 'ni en créant un brouillon déjà hors stats');
select throws_ok($$insert into public.invoice_stats_changes (invoice_id, excluded) values ('86000000-0000-0000-0000-000000000001', true)$$,
                 '42501', null, 'l''historique ne s''écrit pas à la main');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok($$select public.set_invoice_stats_excluded('86000000-0000-0000-0000-000000000001', true)$$,
                 '42501', null, 'le technicien non plus');
select is_empty('select 1 from public.invoice_stats_changes', 'ni lecture de l''historique');

-- Direction --------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select pg_temp.mesurer('avant');
select lives_ok($$select public.set_invoice_stats_excluded('86000000-0000-0000-0000-000000000001', true, ' Formation ')$$,
                'la direction sort une facture émise');
select pg_temp.mesurer('hors');

select results_eq($$select excluded, reason, changed_by from public.invoice_stats_changes
                    where invoice_id = '86000000-0000-0000-0000-000000000001'$$,
  $$values (true, 'Formation', '00000000-0000-0000-0000-0000000000d1'::uuid)$$, 'motif et auteur gardés');
select ok((select stats_excluded from public.v_invoices_overview where id = '86000000-0000-0000-0000-000000000001'),
          'visible dans la liste des factures');

select is(pg_temp.m('avant', 'perf', 'labor_ht') - pg_temp.m('hors', 'perf', 'labor_ht'), 93.33, 'performance : main d''œuvre retirée, avoir de 10 déduit');
select is(pg_temp.m('avant', 'perf', 'sales_margin_ht') - pg_temp.m('hors', 'perf', 'sales_margin_ht'), 26.67, 'performance : marge de la pièce retirée, avoir déduit');
select is(pg_temp.m('avant', 'perf', 'billed_hours') - pg_temp.m('hors', 'perf', 'billed_hours'), 1::numeric, 'performance : heures facturées retirées');
select is(pg_temp.m('avant', 'perf', 'worked_hours') - pg_temp.m('hors', 'perf', 'worked_hours'), 2::numeric, 'performance : heures badgées de l''OR retirées');
select is(pg_temp.m('hors', 'perf', 'excluded_hours'), 2::numeric, 'heures retirées données à part (occupation)');
select is(pg_temp.m('hors', 'perf', 'ro_count'), 1::numeric, 'performance : un OR facturé');
select is(pg_temp.m('avant', 'mo') - pg_temp.m('hors', 'mo'), 100::numeric, 'CA par type de main d''œuvre');
select is(pg_temp.m('avant', 'mois', 'total_ht') - pg_temp.m('hors', 'mois', 'total_ht'), 140::numeric,
          'CA du mois : facture (150) et son avoir (10) retirés');
select is(pg_temp.m('avant', 'mois', 'parts_margin_ht') - pg_temp.m('hors', 'mois', 'parts_margin_ht'), 30::numeric, 'marge des pièces du mois');
select is(pg_temp.m('avant', 'mois', 'invoice_count') - pg_temp.m('hors', 'mois', 'invoice_count'), 1::numeric, 'nombre de factures du mois');
select is(pg_temp.m('avant', 'rapport', 'revenue_ht') - pg_temp.m('hors', 'rapport', 'revenue_ht'), 140::numeric, 'rapport mensuel');
select is(pg_temp.m('avant', 'renta') - pg_temp.m('hors', 'renta'), 140::numeric, 'rentabilité : facture moins son avoir');
select is(pg_temp.m('hors', 'piece'), 0::numeric, 'ventes de la pièce');
select is(pg_temp.m('avant', 'client', 'revenue_ht') - pg_temp.m('hors', 'client', 'revenue_ht'), 150::numeric, 'CA de la fiche client');

-- Ce qui ne change pas
select is(pg_temp.m('avant', 'client', 'balance_due'), pg_temp.m('hors', 'client', 'balance_due'), 'le client doit toujours la facture');
select is((select v -> 'treso' from mesures where etape = 'avant'), (select v -> 'treso' from mesures where etape = 'hors'), 'trésorerie inchangée');
select is((select number from public.invoices where id = '86000000-0000-0000-0000-000000000001'), 'F96001', 'numéro gardé');
select throws_ok($$update public.invoices set total_ht = 1 where id = '86000000-0000-0000-0000-000000000001'$$,
                 '42501', null, 'la facture émise reste figée');

-- Remise dans les statistiques
select public.set_invoice_stats_excluded('86000000-0000-0000-0000-000000000001', false);
select pg_temp.mesurer('remise');
select is((select v from mesures where etape = 'remise'), (select v from mesures where etape = 'avant'), 'remise : tous les chiffres reviennent');

-- Brouillon hors stats refait par la réception à partir de l'OR
reset role;
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status) values
  ('56000000-0000-0000-0000-000000000003', 'OR96003', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Brouillon', 'to_invoice');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.build_invoice_draft(array['56000000-0000-0000-0000-000000000003'::uuid]) as draft \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.set_invoice_stats_excluded(:'draft', true, 'Formation');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.rebuild_invoice_draft(:'draft', array['56000000-0000-0000-0000-000000000003'::uuid]) as rebuilt \gset
select results_eq(format($$select i.stats_excluded, c.reason from public.invoices i
                    join public.invoice_stats_changes c on c.invoice_id = i.id where i.id = %L$$, :'rebuilt'),
  $$values (true, 'Formation')$$, 'brouillon refait : toujours hors stats, avec son motif');
select throws_ok($$select public.rebuild_invoice_draft('86000000-0000-0000-0000-000000000002', array['56000000-0000-0000-0000-000000000002'::uuid])$$,
                 '42501', null, 'une facture émise ne se refait pas');
select public.duplicate_invoice(:'rebuilt') as copie \gset
select is((select stats_excluded from public.invoices where id = :'copie'), false,
          'copie : comptée par défaut');

select * from finish();
rollback;
