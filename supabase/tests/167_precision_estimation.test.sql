-- =============================================================================
-- Performance : écart d'estimation borné entre 0 et 100 %
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(4);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

set local session_replication_role = replica;
-- OR1 : 2 h estimées, 0,25 h badgée par Alice (ancien calcul : 700 %)
-- OR2 : 1 h estimée, 1 h badgée par Alice, 3 h par Bruno, et un badgeage d'Alice resté ouvert
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, technician_id, created_at) values
  ('51000000-0000-0000-0000-000000000001', 'OR91001', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', '10000000-0000-0000-0000-0000000000a1', now() - interval '1 day'),
  ('51000000-0000-0000-0000-000000000002', 'OR91002', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Vidange', '10000000-0000-0000-0000-0000000000a1', now() - interval '1 day');
insert into public.ro_lines (repair_order_id, kind, line_type, description, estimated_hours) values
  ('51000000-0000-0000-0000-000000000001', 'planned', 'labor', 'Disques', 2),
  ('51000000-0000-0000-0000-000000000002', 'planned', 'labor', 'Vidange', 1);
insert into public.time_entries (repair_order_id, technician_id, started_at, ended_at) values
  ('51000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1',
   now() - interval '5 hours', now() - interval '4 hours 45 minutes'),
  ('51000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000a1',
   now() - interval '4 hours', now() - interval '3 hours'),
  ('51000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000b1',
   now() - interval '8 hours', now() - interval '5 hours'),
  ('51000000-0000-0000-0000-000000000002', '10000000-0000-0000-0000-0000000000a1', now() - interval '2 hours', null);
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('81000000-0000-0000-0000-000000000001', 'F91001', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now(), :'today'::date + 30, 300, 60, 360);
insert into public.invoice_lines (invoice_id, repair_order_id, line_type, description, unit_price, quantity, billed_hours) values
  ('81000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000001', 'labor', 'Disques', 200, 1, 2),
  ('81000000-0000-0000-0000-000000000001', '51000000-0000-0000-0000-000000000002', 'labor', 'Vidange', 100, 1, 1);
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- OR1 : |2 − 0,25| ÷ 2 = 87,5 % ; OR2 : 0 % (temps de Bruno et badgeage ouvert ignorés) ; moyenne 43,8
select is(
  (select estimate_deviation_percent from public.technician_performance(:'today'::date - 7, :'today'::date + 1)
   where technician_id = '10000000-0000-0000-0000-0000000000a1'),
  43.8::numeric,
  'Écart rapporté au plus grand des deux temps, badgeages du technicien de l''OR seulement');

select ok(
  (select bool_and(estimate_deviation_percent between 0 and 100)
   from public.technician_performance() where estimate_deviation_percent is not null),
  'L''écart reste entre 0 et 100 %');

-- Temps badgé supérieur à l'estimation : 1 h estimée, 4 h badgées → 75 %
reset role;
set local session_replication_role = replica;
delete from public.time_entries where repair_order_id = '51000000-0000-0000-0000-000000000001';
update public.ro_lines set estimated_hours = 1 where repair_order_id = '51000000-0000-0000-0000-000000000001';
insert into public.time_entries (repair_order_id, technician_id, started_at, ended_at) values
  ('51000000-0000-0000-0000-000000000001', '10000000-0000-0000-0000-0000000000a1',
   now() - interval '12 hours', now() - interval '8 hours');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select is(
  (select estimate_deviation_percent from public.technician_performance(:'today'::date - 7, :'today'::date + 1)
   where technician_id = '10000000-0000-0000-0000-0000000000a1'),
  37.5::numeric,
  'Dépassement : 4 h badgées pour 1 h estimée comptent 75 %, pas 300 %');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ select * from public.technician_performance() $$, '42501', null,
                 'Toujours réservé à la direction');

select * from finish();
rollback;
