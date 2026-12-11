-- =============================================================================
-- Facture : heures du devis accepté (devis fait depuis l'OR) et date de fin de l'OR
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

-- OR dont une tâche est chiffrée à 5 h, 80 €/h au devis accepté ; le mécano finit en 2 h
set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at) values
  ('50000000-0000-0000-0000-000000001781', 'OR91781', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Embrayage', 'in_progress', now() - interval '5 days'),
  ('50000000-0000-0000-0000-000000001782', 'OR91782', '30000000-0000-0000-0000-000000000002',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Vidange', 'in_progress', now() - interval '5 days');
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours, created_at) values
  ('51000000-0000-0000-0000-000000001781', '50000000-0000-0000-0000-000000001781', 'done', 1, 'labor',
   'Remplacement embrayage', 2, now() - interval '5 days'),
  ('51000000-0000-0000-0000-000000001782', '50000000-0000-0000-0000-000000001781', 'done', 2, 'labor',
   'Réglage freins', 3, now() - interval '5 days'),
  ('51000000-0000-0000-0000-000000001783', '50000000-0000-0000-0000-000000001782', 'done', 1, 'labor',
   'Vidange', 1, now() - interval '5 days');
insert into public.quotes (id, number, status, repair_order_id, client_id, vehicle_id, accepted_at, created_at) values
  ('60000000-0000-0000-0000-000000001781', 'DV91781', 'accepted', '50000000-0000-0000-0000-000000001781',
   '20000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', now(), now() - interval '4 days');
insert into public.quote_lines (quote_id, section, position, line_type, description, unit_price, quantity, source_ro_line_id) values
  ('60000000-0000-0000-0000-000000001781', 'done', 1, 'labor', 'Remplacement embrayage', 80, 5,
   '51000000-0000-0000-0000-000000001781');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select is(public.pre_quote_work('50000000-0000-0000-0000-000000001781') is null
          or not exists (select 1 from jsonb_array_elements(public.pre_quote_work('50000000-0000-0000-0000-000000001781') -> 'lines') x
                         where x ->> 'description' = 'Remplacement embrayage'), true,
          'Tâche pas encore faite au devis : pas dans « Travaux réalisés avant le devis »');

-- Brouillon préparé avant la fin : pas encore de date
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000001781']::uuid[]) as invoice_id \gset
select is((select service_date from public.invoices where id = :'invoice_id'), null, 'OR pas terminé : pas de date');
select results_eq(
  format($$ select quantity, billed_hours, unit_price, net_ht from public.invoice_lines
            where invoice_id = %L and description = 'Remplacement embrayage' $$, :'invoice_id'),
  $$ values (5.00::numeric, 5.00::numeric, 80.00::numeric, 400.00::numeric) $$,
  'Les 5 h à 80 € acceptées par le client, pas les 2 h du mécano');
select is((select quantity from public.invoice_lines where invoice_id = :'invoice_id' and description = 'Réglage freins'),
          3.00, 'Tâche hors devis : temps du mécano, comme avant');

-- L'OR se termine : la date suit
reset role;
set local session_replication_role = origin;
select set_config('rts.system', 'on', true);
update public.repair_orders set status = 'work_done', completed_at = '2026-11-18 23:30+00'
 where id = '50000000-0000-0000-0000-000000001781';
select is((select service_date from public.invoices where id = :'invoice_id'), '2026-11-19'::date,
          'Date de fin de l''OR, au jour de Paris');
update public.repair_orders set status = 'work_done', completed_at = '2026-11-20 10:00+01'
 where id = '50000000-0000-0000-0000-000000001782';
select set_config('rts.system', '', true);

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
update public.invoices set service_date = '2026-11-01' where id = :'invoice_id';
reset role;
select set_config('rts.system', 'on', true);
update public.repair_orders set completed_at = '2026-11-19 10:00+01' where id = '50000000-0000-0000-0000-000000001781';
select set_config('rts.system', '', true);
select is((select service_date from public.invoices where id = :'invoice_id'), '2026-11-01'::date,
          'Date choisie à la main : jamais changée');

-- Facture créée après la fin de l'OR
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000001782']::uuid[]) as after_id \gset
select is((select service_date from public.invoices where id = :'after_id'), '2026-11-20'::date,
          'Facture créée : date de fin de l''OR');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000001781',
                                        '50000000-0000-0000-0000-000000001782']::uuid[]) as grouped_id \gset
select is((select service_date from public.invoices where id = :'grouped_id'), '2026-11-20'::date,
          'Facture groupée : fin du dernier OR');
select public.issue_invoice(:'after_id');
select is((select service_date from public.invoices where id = :'after_id'), '2026-11-20'::date,
          'Facture émise : la date de fin de l''OR reste');

select * from finish();
rollback;
