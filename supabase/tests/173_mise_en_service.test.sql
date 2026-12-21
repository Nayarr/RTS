-- =============================================================================
-- Date de mise en service : la période d'essai sort des stats et du pilotage
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(13);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

update public.company_settings set go_live_on = null;
set local session_replication_role = replica;
-- Essai : facture émise il y a 10 jours, payée aujourd'hui, annulée par avoir ; vraie facture d'hier, payée
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, technician_id, created_at) values
  ('53000000-0000-0000-0000-000000000001', 'OR93001', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Essai', '10000000-0000-0000-0000-0000000000a1', now() - interval '12 days'),
  ('53000000-0000-0000-0000-000000000002', 'OR93002', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Réel', '10000000-0000-0000-0000-0000000000a1', now() - interval '2 days');
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('83000000-0000-0000-0000-000000000001', 'F93001', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '10 days', :'today'::date + 30, 100, 20, 120),
  ('83000000-0000-0000-0000-000000000002', 'F93002', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '1 day', :'today'::date + 30, 300, 60, 360);
insert into public.invoice_repair_orders (invoice_id, repair_order_id) values
  ('83000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001'),
  ('83000000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000002');
insert into public.invoice_lines (invoice_id, repair_order_id, line_type, description, unit_price, quantity, billed_hours, labor_category, vat_rate) values
  ('83000000-0000-0000-0000-000000000001', '53000000-0000-0000-0000-000000000001', 'labor', 'Essai', 100, 1, 1, 'pl', 20),
  ('83000000-0000-0000-0000-000000000002', '53000000-0000-0000-0000-000000000002', 'labor', 'Réel', 300, 1, 3, 'pl', 20);
insert into public.payments (invoice_id, amount_ttc, method, paid_on) values
  ('83000000-0000-0000-0000-000000000001', 120, 'cash', :'today'::date),
  ('83000000-0000-0000-0000-000000000002', 360, 'cash', :'today'::date);
insert into public.credit_notes (invoice_id, number, amount_ht, vat_rate, reason, issued_at) values
  ('83000000-0000-0000-0000-000000000001', 'AV93001', 100, 20, 'Essai', now());
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- Sans date de mise en service : tout compte
select is(public.go_live_at(), '-infinity'::timestamptz, 'Sans date réglée : aucune limite');
select ok(public.invoice_in_reporting('83000000-0000-0000-0000-000000000001'), 'Sans date réglée : l''essai compte');
select is((select labor_ht from public.technician_performance(:'today'::date - 30, :'today'::date + 1)
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          300::numeric, 'Sans date réglée : CA MO de la vraie facture, l''essai est annulé par son avoir');

-- Mise en service il y a 5 jours
reset role;
update public.company_settings set go_live_on = :'today'::date - 5;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');

select is(public.go_live_at(), ((:'today'::date - 5)::timestamp at time zone 'Europe/Paris'),
          'Début : minuit, heure de Paris, du jour de mise en service');
select ok(not public.invoice_in_reporting('83000000-0000-0000-0000-000000000001'), 'Facture d''essai hors stats');
select ok(public.invoice_in_reporting('83000000-0000-0000-0000-000000000002'), 'Vraie facture dans les stats');

select is((select labor_ht from public.technician_performance(:'today'::date - 30, :'today'::date + 1)
           where technician_id = '10000000-0000-0000-0000-0000000000a1'),
          300::numeric, 'Performance : seulement la vraie facture');
select is((select sum(amount_ht) from public.labor_revenue_by_category(3)), 300::numeric,
          'CA par type de main d''œuvre : seulement la vraie facture');
select is((select count(*) from public.v_invoice_line_economics where invoice_id = '83000000-0000-0000-0000-000000000001'),
          0::bigint, 'Lignes chiffrées (CA mensuel, rapport, rentabilité) : essai absent');
select is((select sum(credit_notes_ht) from public.monthly_statistics(3)), 0::numeric,
          'Statistiques mensuelles : l''avoir de l''essai ne compte pas, même émis après la mise en service');
select is(((public.monthly_report(date_trunc('month', :'today'::date)::date)) -> 'figures' -> 'collected_ttc')::numeric,
          360::numeric, 'Rapport mensuel : encaissement de la vraie facture seulement');
select is(((public.treasury_overview()) -> 'collected_this_month')::numeric, 360::numeric,
          'Trésorerie : encaissements du mois sans le paiement de l''essai');

-- La facture d'essai reste dans l'historique
select is((select count(*) from public.v_invoices_overview where id = '83000000-0000-0000-0000-000000000001'),
          1::bigint, 'Facture d''essai toujours consultable (liste, client, OR)');

select * from finish();
rollback;
