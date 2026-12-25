-- =============================================================================
-- Facture : pas d'émission tant qu'une de ses pièces n'est pas « Reçue »
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

\ir helpers/fixtures.psql

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at) values
  ('50000000-0000-0000-0000-000000002291', 'OR92291', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'to_invoice', now());
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price, order_status) values
  ('51000000-0000-0000-0000-000000002291', '50000000-0000-0000-0000-000000002291', 'done', 1, 'labor', 'Freins', 1, 1, 90, null),
  ('51000000-0000-0000-0000-000000002292', '50000000-0000-0000-0000-000000002291', 'done', 2, 'part', E'Disque\nAvant', null, 2, 200, 'to_order'),
  ('51000000-0000-0000-0000-000000002293', '50000000-0000-0000-0000-000000002291', 'done', 3, 'part', 'Plaquettes', null, 1, 80, 'ordered'),
  ('51000000-0000-0000-0000-000000002294', '50000000-0000-0000-0000-000000002291', 'done', 4, 'part', 'Capteur', null, 1, 50, null),
  ('51000000-0000-0000-0000-000000002295', '50000000-0000-0000-0000-000000002291', 'done', 5, 'part', 'Graisse', null, 1, 10, 'received');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002291']::uuid[]) as i1 \gset
select ok(:'i1' is not null, 'Le brouillon se prépare avant l''arrivée des pièces');
select results_eq(
  format($$ select split_part(description, E'\n', 1), order_status::text, repair_order_number
            from public.invoice_pending_parts(%L) $$, :'i1'),
  $$ values ('Disque', 'to_order', 'OR92291'), ('Plaquettes', 'ordered', 'OR92291'), ('Capteur', 'to_order', 'OR92291') $$,
  'Pièces pas reçues listées ; sans statut : à commander');
select throws_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'P0001',
  'Pièces pas encore reçues : « Disque » (OR92291, à commander), « Plaquettes » (OR92291, commandée), « Capteur » (OR92291, à commander). Passe-les en « Reçue » sur l''OR avant d''émettre la facture',
  'Émission refusée, pièces citées');
select is((select status::text from public.invoices where id = :'i1'), 'draft', 'La facture reste en brouillon');

-- Pièce finalement pas utilisée : enlevée du brouillon, elle ne bloque plus
delete from public.invoice_lines where invoice_id = :'i1' and description = 'Capteur';
update public.ro_lines set order_status = 'received' where id = '51000000-0000-0000-0000-000000002292';
select results_eq(format($$ select description from public.invoice_pending_parts(%L) $$, :'i1'),
                  $$ values ('Plaquettes') $$, 'Une pièce commandée bloque encore');
select throws_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'P0001', null, 'Émission toujours refusée');
update public.ro_lines set order_status = 'received' where id = '51000000-0000-0000-0000-000000002293';
select is_empty(format($$ select * from public.invoice_pending_parts(%L) $$, :'i1'), 'Tout est reçu : rien à signaler');
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'Facture émise');

-- Ancienne facture émise avec une pièce pas reçue, annulée par un avoir : l'OR est clos, la nouvelle facture passe
reset role;
set local session_replication_role = replica;
update public.ro_lines set order_status = 'ordered' where id = '51000000-0000-0000-0000-000000002293';
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is_empty(format($$ select * from public.invoice_pending_parts(%L) $$, :'i1'), 'Facture émise : aucune alerte');
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number)
select id, total_ht, 20, 'Erreur', '' from public.invoices where id = :'i1';
select public.duplicate_invoice(:'i1') as i2 \gset
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i2'), 'Refacturation après avoir : pas de blocage');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select throws_ok(format($$ select * from public.invoice_pending_parts(%L) $$, :'i1'), '42501', null, 'Technicien : lecture refusée');
select pg_temp.act_as_anon();
select throws_ok(format($$ select * from public.invoice_pending_parts(%L) $$, :'i1'), '42501', null, 'Visiteur : lecture refusée');
select * from finish();
rollback;
