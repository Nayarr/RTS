-- =============================================================================
-- « Informer le client » depuis la facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(8);

\ir helpers/fixtures.psql

select public.paris_date(now()) as today \gset

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work) values
  ('52000000-0000-0000-0000-000000000001', 'OR92001', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Vidange'),
  ('52000000-0000-0000-0000-000000000002', 'OR92002', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins');
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc) values
  ('82000000-0000-0000-0000-000000000001', 'F92001', 'issued', '20000000-0000-0000-0000-000000000001',
   'Transports Dupont', now(), :'today'::date + 30, 100, 20, 120),
  ('82000000-0000-0000-0000-000000000002', 'F92002', 'issued', '20000000-0000-0000-0000-000000000001',
   'Transports Dupont', now(), :'today'::date + 30, 200, 40, 240),
  ('82000000-0000-0000-0000-000000000003', 'F92003', 'issued', '20000000-0000-0000-0000-000000000001',
   'Transports Dupont', now(), :'today'::date + 30, 50, 10, 60);
-- F92001 : un seul OR ; F92002 : deux OR (facture groupée) ; F92003 : sans OR
insert into public.invoice_repair_orders (invoice_id, repair_order_id) values
  ('82000000-0000-0000-0000-000000000001', '52000000-0000-0000-0000-000000000001'),
  ('82000000-0000-0000-0000-000000000002', '52000000-0000-0000-0000-000000000001'),
  ('82000000-0000-0000-0000-000000000002', '52000000-0000-0000-0000-000000000002');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

insert into public.client_messages (invoice_id, message_type, channel, recipient)
values ('82000000-0000-0000-0000-000000000001', 'invoice_link', 'email', 'compta@dupont.fr');

select results_eq(
  $$ select client_id, repair_order_id from public.client_messages
     where invoice_id = '82000000-0000-0000-0000-000000000001' $$,
  $$ values ('20000000-0000-0000-0000-000000000001'::uuid, '52000000-0000-0000-0000-000000000001'::uuid) $$,
  'Facture à un seul OR : client et OR repris de la facture');

select is(
  (select label from public.ro_events
   where repair_order_id = '52000000-0000-0000-0000-000000000001' and label like 'Message au client%'
   order by created_at desc limit 1),
  'Message au client (e-mail) : Facture disponible',
  'Historique de l''OR : « Facture disponible »');

insert into public.client_messages (invoice_id, message_type, channel)
values ('82000000-0000-0000-0000-000000000002', 'vehicle_ready', 'sms');
select results_eq(
  $$ select client_id, repair_order_id from public.client_messages
     where invoice_id = '82000000-0000-0000-0000-000000000002' $$,
  $$ values ('20000000-0000-0000-0000-000000000001'::uuid, null::uuid) $$,
  'Facture groupée : client repris, pas d''OR choisi au hasard');

insert into public.client_messages (invoice_id, message_type, channel)
values ('82000000-0000-0000-0000-000000000003', 'invoice_link', 'email');
select results_eq(
  $$ select client_id, repair_order_id from public.client_messages
     where invoice_id = '82000000-0000-0000-0000-000000000003' $$,
  $$ values ('20000000-0000-0000-0000-000000000001'::uuid, null::uuid) $$,
  'Facture sans OR : client de la facture');

-- Message envoyé depuis l'OR : inchangé
insert into public.client_messages (repair_order_id, message_type, channel)
values ('52000000-0000-0000-0000-000000000002', 'vehicle_received', 'sms');
select is(
  (select client_id from public.client_messages
   where repair_order_id = '52000000-0000-0000-0000-000000000002' and message_type = 'vehicle_received'),
  '20000000-0000-0000-0000-000000000001'::uuid,
  'Message depuis l''OR : client de l''OR, comme avant');

select is(public.client_message_label('upcoming_work'), 'Profitez de l''immobilisation',
          'Libellé de « Profitez de l''immobilisation »');

-- Technicien : pas d'accès aux messages
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*) from public.client_messages), 0::bigint, 'Le technicien ne lit pas les messages');
select throws_ok(
  $$ insert into public.client_messages (invoice_id, message_type, channel)
     values ('82000000-0000-0000-0000-000000000001', 'invoice_link', 'email') $$,
  '42501', null, 'Le technicien n''envoie pas de message depuis la facture');

select * from finish();
rollback;
