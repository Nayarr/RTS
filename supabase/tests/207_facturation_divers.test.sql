-- =============================================================================
-- Sous-traitance des travaux avant devis, relances depuis la mise en service, facture de départ d'une location,
-- retard au jour de Paris
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 0, go_live_on = public.paris_date(now()) - 40;
update public.clients set email = 'compta@dupont.test' where id = '20000000-0000-0000-0000-000000000001';
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at) values
  ('50000000-0000-0000-0000-000000002071', 'OR92071', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Expertise', 'quote_pending', now() - interval '1 day');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price, created_at) values
  ('51000000-0000-0000-0000-000000002071', '50000000-0000-0000-0000-000000002071', 'done', 1, 'labor', 'Expertise', 1, 1, 90,
   now() - interval '1 day');
insert into public.subcontracts (supplier_id, repair_order_id, service, cost_ht, margin_percent)
values ('40000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000002071', 'Banc diesel', 300, 20);
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('70000000-0000-0000-0000-000000002071', 'F92071', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '90 days', public.paris_date(now()) - 60, 100, 20, 120),
  ('70000000-0000-0000-0000-000000002072', 'F92072', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '35 days', public.paris_date(now()) - 10, 100, 20, 120),
  ('70000000-0000-0000-0000-000000002073', 'F92073', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont',
   now() - interval '35 days', public.paris_date(now()), 100, 20, 120);
set local session_replication_role = origin;

-- ------------------------------------------------------------ Relances et retard
select results_eq(
  $$ select x ->> 'number' from jsonb_array_elements(public.prepare_overdue_reminders()) c, jsonb_array_elements(c -> 'invoices') x
     where c ->> 'client_id' = '20000000-0000-0000-0000-000000000001' $$,
  $$ values ('F92072'::text) $$, 'Relance : la facture en retard émise depuis la mise en service, pas celle de l''essai');
select is((select payment_status from public.v_invoice_balances where number = 'F92073'), 'pending',
          'Échéance du jour, à Paris : pas encore en retard');
select ok(pg_get_viewdef('public.v_invoice_balances'::regclass) not ilike '%current_date%', 'Retard calculé au jour de Paris');
select ok((select 'security_invoker=on' = any (reloptions) from pg_class where oid = 'public.v_invoice_balances'::regclass),
          'Vue des soldes : droits du lecteur');

-- ------------------------------------------------------------ Travaux avant devis : sous-traitance au brouillon
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002071') as q \gset
select public.set_quote_response(:'q', 'accepted');
select public.settle_pre_quote_work('50000000-0000-0000-0000-000000002071',
         '[{"line_id": "51000000-0000-0000-0000-000000002071", "decision": "billed", "price": 90}]') ->> 'invoice_id' as inv \gset
select results_eq(
  format($$ select description, net_ht, purchase_price from public.invoice_lines where invoice_id = %L order by position $$, :'inv'),
  $$ values ('Expertise', 90.00::numeric, null::numeric), ('Sous-traitance : Banc diesel', 360.00, 300.00) $$,
  'Brouillon : travaux avant devis et sous-traitance');

-- ------------------------------------------------------------ Facture de départ d'une location
insert into public.fleet_vehicles (id, plate, brand, model, category, daily_rate, license_category)
values ('60000000-0000-0000-0000-000000000207', 'RM-207-TR', 'Schmitz', 'Cargobull', 'trailer', 60, 'BE');
insert into public.rentals (id, client_id, fleet_vehicle_id, departure_at, planned_return_at, unit_price, periods, discount_percent, kind, billable)
values ('a0000000-0000-0000-0000-000000000207', '20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000000207',
        now(), now() + interval '3 days', 60, 3, 0, 'loan', true);
reset role;
select set_config('rts.rental_transition', 'on', true);
insert into public.invoices (id, client_id, rental_id)
values ('70000000-0000-0000-0000-000000002074', '20000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000207');
update public.rentals set departure_invoice_id = '70000000-0000-0000-0000-000000002074' where id = 'a0000000-0000-0000-0000-000000000207';
select set_config('rts.rental_transition', '', true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select throws_like($$ delete from public.invoices where id = '70000000-0000-0000-0000-000000002074' $$,
                   'Facture de départ du contrat PR-% : elle ne se supprime pas.%', 'Message clair');
select lives_ok(format($$ delete from public.invoices where id = %L $$, :'inv'), 'Autre brouillon : suppression possible');

select * from finish();
rollback;
