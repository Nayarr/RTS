-- =============================================================================
-- Borne et liens : essais de codes comptés, liens renouvelés avec l'espace client,
-- détail des OR et aide au diagnostic réservés à l'équipe
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

\ir helpers/fixtures.psql

-- ---------------------------------------------------------------- Changement de code
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.set_technician_pin('10000000-0000-0000-0000-0000000000a1', '1234');
select public.set_technician_pin('10000000-0000-0000-0000-0000000000b1', '5678');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is(public.kiosk_change_pin('1234', '5678') ->> 'message', 'Ce code n''est pas disponible, choisis-en un autre',
          'Code indisponible : message inchangé');
reset role;
select is((select count(*)::int from public.kiosk_failed_attempts), 1, 'Code indisponible : tentative comptée');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
do $$ begin for i in 1..4 loop perform public.kiosk_change_pin('1234', '5678'); end loop; end $$;
select is(public.kiosk_change_pin('1234', '2468') ->> 'message', 'Trop de tentatives, patiente une minute.',
          'Cinq essais dans la minute : borne bloquée');
reset role;
delete from public.kiosk_failed_attempts;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is((public.kiosk_change_pin('1234', '2468') ->> 'ok')::boolean, true, 'Un code libre se choisit toujours');

-- ---------------------------------------------------------------- Lien de l'espace client
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins') is not null as created \gset
select id as ro from public.repair_orders where requested_work = 'Freins' order by created_at desc limit 1 \gset
insert into public.ro_lines (repair_order_id, kind, line_type, description, quantity, order_status) values (:'ro', 'done', 'part', 'Plaquettes', 1, 'received');
select public.build_invoice_draft(array[:'ro'::uuid]) as invoice \gset
insert into public.invoice_lines (invoice_id, line_type, description, unit_price, quantity) values (:'invoice', 'part', 'Disque', 100, 1);
select public.issue_invoice(:'invoice');
select id as quote from public.create_quote('Transports Dupont', 'AB-123-CD') \gset
insert into public.quote_lines (quote_id, line_type, description, unit_price, quantity) values (:'quote', 'part', 'Disque', 90, 1);
select public.share_quote(:'quote') as quote_token \gset
select client_id as client from public.quotes where id = :'quote' \gset
select public.reset_client_portal(:'client') as portal \gset
select pg_temp.act_as_anon();
select public.public_get_document(:'portal') -> 'invoices' -> 0 ->> 'token' as invoice_token \gset
select is(public.public_get_document(:'invoice_token') ->> 'type', 'invoice', 'Espace client : la facture s''ouvre');
select is(public.public_get_document(:'quote_token'), null, 'Changer le lien : l''ancien lien du devis est coupé');
select is(jsonb_array_length(public.public_get_document(:'portal') -> 'quotes'), 1, 'Le devis à signer reste dans l''espace');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.reset_client_portal(:'client') as portal2 \gset
select pg_temp.act_as_anon();
select is(public.public_get_document(:'invoice_token'), null, 'Changer le lien : l''ancien lien de la facture est coupé');
select is(public.public_get_document(public.public_get_document(:'portal2') -> 'invoices' -> 0 ->> 'token') ->> 'type', 'invoice',
          'Nouvel espace : la facture s''ouvre avec son nouveau lien');
select is(public.public_get_document(public.public_get_document(:'portal2') -> 'quotes' -> 0 ->> 'token') ->> 'status', 'sent',
          'Nouvel espace : le devis reste à signer');

-- Beaucoup de factures réglées plus récentes : la facture à régler reste dans l'espace
reset role;
select set_config('request.jwt.claims', '', true);
set local session_replication_role = replica;
insert into public.invoices (client_id, status, number, issued_at, due_date, client_name, total_ht, total_vat, total_ttc)
select :'client', 'issued', 'T' || n, now() + n * interval '1 minute', current_date, 'Transports Dupont', 0, 0, 0
from generate_series(1, 45) n;
set local session_replication_role = origin;
select is((select count(*)::int from jsonb_array_elements(public.public_find_document(:'portal2') -> 'invoices') i
           where (i ->> 'balance_due')::numeric > 0), 1, 'Facture à régler toujours listée');

-- ---------------------------------------------------------------- Lecture des OR

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from public.ro_lines), 0, 'Borne : aucune ligne d''OR');
select is((select count(*)::int from public.time_entries), 0, 'Borne : aucun temps passé');
select lives_ok($$ select public.workshop_board() $$, 'Écran atelier : le tableau s''affiche toujours');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select isnt((select count(*)::int from public.ro_lines), 0, 'Bureau : lignes toujours lues');

-- ---------------------------------------------------------------- Aide au diagnostic et fonctions internes
reset role;
insert into public.knowledge_documents (id, title, status) values ('70000000-0000-0000-0000-000000002010', 'Notice', 'ready');
insert into public.knowledge_chunks (document_id, position, page, content)
values ('70000000-0000-0000-0000-000000002010', 1, 1, 'Voyant pression huile moteur');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.search_knowledge('voyant huile') where title = 'Notice'), 1, 'Technicien : notice trouvée');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c1');
select is((select count(*)::int from public.search_knowledge('voyant huile')), 0, 'Borne : pas de notice');
reset role;
update public.profiles set is_active = false where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is((select count(*)::int from public.search_knowledge('voyant huile')), 0, 'Compte désactivé : pas de notice');
select throws_ok($$ select public.refused_work_mention(gen_random_uuid()) $$, '42501', null, 'Travaux refusés : fonction interne');
select throws_ok($$ select public.client_vat_exemption(gen_random_uuid()) $$, '42501', null, 'Exonération de TVA : fonction interne');
select throws_ok($$ select public.leave_rate_at(gen_random_uuid(), current_date) $$, '42501', null, 'Droits à congés : fonction interne');

select * from finish();
rollback;
