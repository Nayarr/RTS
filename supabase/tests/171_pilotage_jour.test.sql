-- =============================================================================
-- Pilotage : vue « Jour » (p_from = jour, p_to = lendemain), bornes au fuseau de Paris
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

\ir helpers/fixtures.psql

-- Jour du passage à l'heure d'été (29/03/2026, 23 h) : les bornes suivent l'heure de Paris
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, technician_id, created_at) values
  ('52000000-0000-0000-0000-000000000001', 'OR92001', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', '10000000-0000-0000-0000-0000000000a1',
   timestamptz '2026-03-28 10:00 Europe/Paris'),
  ('52000000-0000-0000-0000-000000000002', 'OR92002', '30000000-0000-0000-0000-000000000003',
   '20000000-0000-0000-0000-000000000002', 'vul', 'Vidange', '10000000-0000-0000-0000-0000000000a1',
   timestamptz '2026-03-28 10:00 Europe/Paris');
-- Factures : 23 h 30 le 29 (comptée le 29), 0 h 30 le 30 (comptée le 30)
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('82000000-0000-0000-0000-000000000001', 'F92001', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   timestamptz '2026-03-29 23:30 Europe/Paris', date '2026-04-29', 300, 60, 360),
  ('82000000-0000-0000-0000-000000000002', 'F92002', 'issued', '20000000-0000-0000-0000-000000000002', 'Logistique Martin',
   timestamptz '2026-03-30 00:30 Europe/Paris', date '2026-04-30', 100, 20, 120);
insert into public.invoice_lines (invoice_id, repair_order_id, line_type, description, unit_price, quantity, billed_hours) values
  ('82000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001', 'labor', 'Freins', 300, 1, 3),
  ('82000000-0000-0000-0000-000000000002', '52000000-0000-0000-0000-000000000002', 'labor', 'Vidange', 100, 1, 1);
-- Badgeages : 22 h - 23 h 30 le 29, puis 0 h 15 - 1 h le 30
insert into public.time_entries (repair_order_id, technician_id, started_at, ended_at) values
  ('52000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1',
   timestamptz '2026-03-29 22:00 Europe/Paris', timestamptz '2026-03-29 23:30 Europe/Paris'),
  ('52000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000a1',
   timestamptz '2026-03-30 00:15 Europe/Paris', timestamptz '2026-03-30 01:00 Europe/Paris');
-- Présence : 8 h - 12 h le 29, 8 h - 16 h le 30
insert into public.clock_events (technician_id, event_type, occurred_at, work_date, source) values
  ('10000000-0000-0000-0000-0000000000a1', 'in', timestamptz '2026-03-29 08:00 Europe/Paris', date '2026-03-29', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'out', timestamptz '2026-03-29 12:00 Europe/Paris', date '2026-03-29', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'in', timestamptz '2026-03-30 08:00 Europe/Paris', date '2026-03-30', 'kiosk'),
  ('10000000-0000-0000-0000-0000000000a1', 'out', timestamptz '2026-03-30 16:00 Europe/Paris', date '2026-03-30', 'kiosk');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

select results_eq(
  $$ select labor_ht, ro_count, billed_hours, worked_hours, presence_hours
     from public.technician_performance('2026-03-29', '2026-03-30')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values (300::numeric, 1::bigint, 3::numeric, 1.5::numeric, 4::numeric) $$,
  'Jour du 29 : facture de 23 h 30, badgeage du soir et présence du 29 seulement');

select results_eq(
  $$ select labor_ht, ro_count, billed_hours, worked_hours, presence_hours
     from public.technician_performance('2026-03-30', '2026-03-31')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values (100::numeric, 1::bigint, 1::numeric, 0.75::numeric, 8::numeric) $$,
  'Jour du 30 : facture de 0 h 30 et badgeage d''après minuit comptés le 30, pas la veille');

select is(
  (select labor_ht from public.technician_performance('2026-03-31', '2026-04-01')
   where technician_id = '10000000-0000-0000-0000-0000000000a1'),
  0::numeric, 'Jour sans facture : rien');

select results_eq(
  $$ select client_name, ro_count, labor_ht from public.profitability_report('2026-03-29', '2026-03-30')
     where client_id in ('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002') $$,
  $$ values ('Transports Dupont', 1::bigint, 300::numeric) $$,
  'Rentabilité du 29 : seule la facture de 23 h 30');

select results_eq(
  $$ select client_name, ro_count, labor_ht from public.profitability_report('2026-03-30', '2026-03-31')
     where client_id in ('20000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002') $$,
  $$ values ('Logistique Martin', 1::bigint, 100::numeric) $$,
  'Rentabilité du 30 : seule la facture de 0 h 30');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ select * from public.technician_performance('2026-03-29', '2026-03-30') $$, '42501', null,
                 'Vue jour toujours réservée à la direction');

select * from finish();
rollback;
