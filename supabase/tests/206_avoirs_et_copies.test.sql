-- =============================================================================
-- Avoirs (pneus, TVA sur la marge, rentabilité), copies de factures et de devis, contrat du mois, OR à 0 €,
-- exonération de TVA retirée
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 15;
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, technician_id, created_at)
select ('50000000-0000-0000-0000-00000000206' || n)::uuid, 'OR9206' || n, '30000000-0000-0000-0000-000000000001',
       '20000000-0000-0000-0000-000000000001', 'pl', 'Travaux', 'to_invoice', '10000000-0000-0000-0000-0000000000a1', now()
from generate_series(1, 4) n;
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price, discount_percent) values
  ('50000000-0000-0000-0000-000000002062', 'done', 1, 'labor', 'Offert', 1, 1, 90, 100),
  ('50000000-0000-0000-0000-000000002063', 'done', 1, 'labor', 'Freins', 2, 1, 90, 0),
  ('50000000-0000-0000-0000-000000002064', 'done', 1, 'labor', 'Vidange', 1, 1, 100, 0);
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- ------------------------------------------------------------ Pneus : retour en stock avec l'avoir
select public.add_tires('pl', '31580225', 'avant', 'Marque206', 'M1', 'neuf', 8, 300, 400) as tire \gset
select part_id as tire_part from public.tires where id = :'tire' \gset
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price, part_id)
values ('50000000-0000-0000-0000-000000002061', 'planned', 1, 'part', 'Pneu', 2, 400, :'tire_part');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002061']::uuid[]) as t1 \gset
select public.issue_invoice(:'t1');
select is((select stock_qty from public.tires where id = :'tire'), 6, 'Facture émise : 2 pneus sortis');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number, restock_tires) values (:'t1', 100, 20, 'Geste', '', true);
select is((select stock_qty from public.tires where id = :'tire'), 6, 'Avoir partiel : stock inchangé');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number, restock_tires)
select id, total_ht - 100, 20, 'Erreur', '', true from public.invoices where id = :'t1';
select is((select stock_qty from public.tires where id = :'tire'), 8, 'Avoirs de toute la facture : pneus remis en stock une fois');
select ok(exists (select 1 from public.tire_movements where tire_id = :'tire' and reason = 'correction' and quantity = 2
                  and note like 'Avoir AV% : pneus remis en stock'), 'Mouvement de stock tracé');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002061']::uuid[]) as t2 \gset
select public.issue_invoice(:'t2');
select is((select stock_qty from public.tires where id = :'tire'), 6, 'Refacturation : 2 pneus sortis, pas 4');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number)
select id, total_ht, 20, 'Pneus gardés par le client', '' from public.invoices where id = :'t2';
select is((select stock_qty from public.tires where id = :'tire'), 6, 'Sans la case : stock inchangé');

-- ------------------------------------------------------------ TVA sur la marge
insert into public.fleet_vehicles (id, plate, brand, model, category, daily_rate)
values ('f0000000-0000-0000-0000-000000000206', 'VE-206-AA', 'Renault', 'Master', 'van', 80);
select public.sell_fleet_vehicle('f0000000-0000-0000-0000-000000000206', '20000000-0000-0000-0000-000000000001', now(), 1000,
                                 'margin', 12000, 9000) as m \gset
select throws_ok(format($$ select public.duplicate_invoice(%L) $$, :'m'), 'P0001',
                 'Vente à la TVA sur la marge : cette facture ne se duplique pas', 'Vente sur la marge : pas de copie');
select public.issue_invoice(:'m');
select throws_ok(format($$ insert into public.credit_notes (invoice_id, amount_ht, vat_rate, number) values (%L, 100, 20, '') $$, :'m'),
                 'P0001', null, 'Avoir avec une TVA détaillée : refusé');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number) values (:'m', 1000, 0, 'Remise', '');
select results_eq(format($$ select amount_ht, total_vat, total_ttc from public.credit_notes where invoice_id = %L $$, :'m'),
                  $$ values (958.33::numeric, 41.67::numeric, 1000.00::numeric) $$, 'Avoir partiel : TVA au prorata');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number, margin_vat) values (:'m', 11000, 0, 'Annulation', '', 1);
select results_eq(
  format($$ select sum(amount_ht), sum(total_vat), sum(total_ttc) from public.credit_notes where invoice_id = %L $$, :'m'),
  format($$ select total_ht, total_vat, total_ttc from public.invoices where id = %L $$, :'m'),
  'Vente annulée : HT, TVA et TTC des avoirs égaux à ceux de la facture');
select is((select balance_due from public.v_invoice_balances where invoice_id = :'m'), 0::numeric, 'Plus rien à payer');
select throws_like(format($$ insert into public.credit_notes (invoice_id, amount_ht, vat_rate, number) values (%L, 1, 0, '') $$, :'m'),
                   '%dépasserait%', 'Avoir au-delà de la vente : refusé');
select is((select count(*)::int from public.credit_notes where margin_vat is not null and invoice_id <> :'m'), 0,
          'Autres avoirs : pas de TVA sur la marge');

-- ------------------------------------------------------------ Copies : fournitures une seule fois
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002064']::uuid[]) as f \gset
select public.duplicate_invoice(:'f') as fc \gset
select is((select total_ht from public.v_invoice_totals where invoice_id = :'fc'),
          (select total_ht from public.v_invoice_totals where invoice_id = :'f'), 'Copie de facture : même total');
select is((select count(*)::int from public.invoice_lines where invoice_id = :'fc' and line_type = 'consumable'), 1,
          'Fournitures et recyclage : une ligne');
select is((select count(*)::int from public.invoice_lines where invoice_id = :'fc' and source_ro_line_id is not null), 1,
          'Copie : lien avec la ligne de l''OR gardé');
select id as q from public.create_quote('Transports Dupont', 'AB-206-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q', 'planned', 1, 'part', 'Filtre', 1, 100, 20);
select public.duplicate_quote(:'q') as qc \gset
select is((select total_ht from public.v_quote_totals where quote_id = :'qc'), 115.00, 'Copie de devis : fournitures une fois');

-- ------------------------------------------------------------ Exonération retirée : taux de chaque ligne
update public.invoice_lines set vat_rate = 5.5 where invoice_id = :'f' and description = 'Vidange';
select public.set_invoice_vat_exempt(:'f', true);
select is((select sum(vat_rate) from public.invoice_lines where invoice_id = :'f'), 0::numeric, 'Exonérée : TVA à 0');
select public.duplicate_invoice(:'f') as fx \gset
select ok((select vat_exempt and vat_exempt_mention is not null from public.invoices where id = :'fx'),
          'Copie d''une facture exonérée : exonération et mention gardées');
select public.set_invoice_vat_exempt(:'f', true);
select public.set_invoice_vat_exempt(:'f', false);
select results_eq(format($$ select description, vat_rate from public.invoice_lines where invoice_id = %L order by position $$, :'f'),
                  $$ values ('Vidange', 5.50::numeric), ('Fournitures et recyclage', 20.00) $$,
                  'Exonération retirée : 5,5 % et 20 % repris');
select public.set_invoice_vat_exempt(:'fx', false);
select is((select vat_rate from public.invoice_lines where invoice_id = :'fx' and description = 'Vidange'), 5.50,
          'Même chose sur la copie');
select public.set_invoice_vat_exempt(:'f', false);
select is((select vat_rate from public.invoice_lines where invoice_id = :'f' and description = 'Vidange'), 5.50,
          'Facture déjà soumise à la TVA : taux inchangés');

-- ------------------------------------------------------------ Contrat d'entretien : un mois, une facture
insert into public.maintenance_contracts (client_id, monthly_price_ht, starts_on, frequency_months)
values ('20000000-0000-0000-0000-000000000001', 250, current_date, 3) returning id as c \gset
select public.build_contract_invoice_draft(:'c') as k1 \gset
select public.issue_invoice(:'k1');
select public.duplicate_invoice(:'k1') as k2 \gset
select is((select service_date from public.invoices where id = :'k2'), (select service_date from public.invoices where id = :'k1'),
          'Copie : même mois');
select throws_like(format($$ select public.issue_invoice(%L) $$, :'k2'), 'Contrat déjà facturé pour ce mois (F%',
                   'Mois déjà facturé : émission refusée');
update public.invoices set service_date = (service_date + interval '1 month')::date where id = :'k2';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'k2'), 'Autre mois : facture émise');

-- ------------------------------------------------------------ OR à 0 €
update public.company_settings set supplies_fee_ht = 0;
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002062']::uuid[]) as z1 \gset
select public.issue_invoice(:'z1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002062']::uuid[]) as z2 \gset
select throws_like(format($$ select public.issue_invoice(%L) $$, :'z2'), 'OR déjà facturé à 0 € (F%', 'Seconde facture à 0 € refusée');
update public.invoice_lines set discount_percent = 0 where invoice_id = :'z2';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'z2'), 'Oubli à facturer : possible');

-- ------------------------------------------------------------ Rentabilité et performance après avoir
create function pg_temp.mo() returns numeric language sql as $$
  select coalesce(sum(p.labor_ht), 0) from public.profitability_report(null, null) p
  where p.vehicle_id = '30000000-0000-0000-0000-000000000001'
$$;
create function pg_temp.perf() returns numeric language sql as $$
  select p.labor_ht from public.technician_performance(null, null) p
  where p.technician_id = '10000000-0000-0000-0000-0000000000a1'
$$;
select pg_temp.mo() as mo, pg_temp.perf() as perf \gset
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002063']::uuid[]) as r1 \gset
select public.issue_invoice(:'r1');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number) values (:'r1', 45, 20, 'Geste', '');
select is(pg_temp.mo() - :mo, 135::numeric, 'Rentabilité : avoir partiel déduit');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number) values (:'r1', 135, 20, 'Erreur', '');
select is(pg_temp.mo() - :mo, 0::numeric, 'Rentabilité : facture annulée retirée');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002063']::uuid[]) as r2 \gset
select public.issue_invoice(:'r2');
select is(pg_temp.mo() - :mo, 180::numeric, 'Rentabilité : refacturation comptée une fois');
select is(pg_temp.perf() - :perf, 180::numeric, 'Performance du technicien : comptée une fois');

select * from finish();
rollback;
