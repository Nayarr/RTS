-- =============================================================================
-- Signature : le client signe le document affiché, rien à signer après la facture, travaux
-- modifiés à faire signer de nouveau, lien vérifié avant de garder l'image
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(32);

\ir helpers/fixtures.psql

create function pg_temp.seen(p_token text) returns text language sql as $$
  select public.public_get_document(p_token) ->> 'fingerprint';
$$;
insert into public.repair_orders (id, vehicle_id, client_id, requested_work) values
  ('50000000-0000-0000-0000-000000002001', '30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', 'Freins'),
  ('50000000-0000-0000-0000-000000002002', '30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', 'Vidange'),
  ('50000000-0000-0000-0000-000000002003', '30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000002', 'Contrôle');
select pg_temp.fake_file('signature') as sig \gset
select pg_temp.fake_file('signature') as sig2 \gset
select pg_temp.fake_file('signature') as sig3 \gset

-- ---------------------------------------------------------------- Devis en ligne
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select id as quote from public.create_quote('Transports Dupont', 'AB-123-CD') \gset
insert into public.quote_lines (quote_id, line_type, description, unit_price, quantity)
values (:'quote', 'part', 'Disque', 90, 1);
select public.share_quote(:'quote') as token \gset
reset role;
select pg_temp.seen(:'token') as seen \gset
select matches(:'seen'::text, '^[0-9a-f]{64}$', 'Le devis en ligne porte son empreinte');
select is(pg_temp.seen(:'token'), :'seen'::text, 'Même devis, même empreinte');
select lives_ok(format($$ select public.check_signature_link(%L, %L) $$, :'token', :'seen'), 'Devis affiché : lien prêt à signer');
select throws_ok(format($$ select public.public_respond_quote(%L, true, 'M. Dupont', %L) $$, :'token', :'sig'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer',
                 'Sans l''empreinte du devis affiché, pas d''accord');
update public.quote_lines set unit_price = 900 where quote_id = :'quote';
select isnt(pg_temp.seen(:'token'), :'seen'::text, 'Prix modifié : autre empreinte');
select throws_ok(format($$ select public.check_signature_link(%L, %L) $$, :'token', :'seen'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer',
                 'Devis modifié : refusé avant de garder l''image');
select throws_ok(format($$ select public.public_respond_quote(%L, true, 'M. Dupont', %L, %L) $$, :'token', :'sig', :'seen'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer', 'Devis modifié : accord refusé');
select is((select status::text from public.quotes where id = :'quote'), 'sent', 'Le devis reste à signer, avec le même lien');
select is(public.public_respond_quote(:'token', true, 'M. Dupont', :'sig', pg_temp.seen(:'token')) ->> 'status', 'accepted',
          'Page rechargée : accord enregistré');
select throws_ok(format($$ select public.check_signature_link(%L, 'x') $$, :'token'), 'P0001', 'Ce devis a déjà reçu une réponse',
                 'Déjà répondu : refusé avant de garder l''image');
select throws_ok($$ select public.check_signature_link(repeat('0', 64), 'x') $$, 'P0002', null,
                 'Lien inconnu : refusé avant de garder l''image');

-- ---------------------------------------------------------------- OR signé en ligne
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_repair_order_signature('50000000-0000-0000-0000-000000002001', 'email') ->> 'token' as ro_token \gset
reset role;
select pg_temp.seen(:'ro_token') as ro_seen \gset
update public.repair_orders set mileage = 1000 where id = '50000000-0000-0000-0000-000000002001';
select is(pg_temp.seen(:'ro_token'), :'ro_seen'::text, 'Le kilométrage relevé ne gêne pas la signature');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
update public.repair_orders set requested_work = E'Freins\nEmbrayage' where id = '50000000-0000-0000-0000-000000002001';
reset role;
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'ro_token', :'sig2', :'ro_seen'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer', 'OR modifié : signature refusée');
select is(public.public_sign_link(:'ro_token', 'M. Dupont', :'sig2', pg_temp.seen(:'ro_token'::text)) ->> 'status', 'signed',
          'Page rechargée : OR signé');

-- Travaux modifiés après la signature
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
update public.repair_orders set requested_work = E'Freins \nEmbrayage\n', technician_note = 'Urgent'
 where id = '50000000-0000-0000-0000-000000002001';
select is((select customer_signature_file_id from public.repair_orders where id = '50000000-0000-0000-0000-000000002001'),
          :'sig2'::uuid, 'Espaces ou note du technicien : signature gardée');
update public.repair_orders set requested_work = E'Freins\nEmbrayage\nBoîte' where id = '50000000-0000-0000-0000-000000002001';
select is((select customer_signature_file_id from public.repair_orders where id = '50000000-0000-0000-0000-000000002001'),
          null, 'Travaux ajoutés : l''OR est à signer de nouveau');
select ok(exists (select 1 from public.ro_events where repair_order_id = '50000000-0000-0000-0000-000000002001'
                  and label = 'Travaux modifiés après la signature : à faire signer de nouveau'
                  and actor_id = '00000000-0000-0000-0000-0000000000e1'), 'Noté dans l''historique de l''OR');
select is(public.repair_order_signature_request('50000000-0000-0000-0000-000000002001') ->> 'status', 'cancelled',
          'L''ancienne demande n''est plus « signée »');
reset role;
select ok(exists (select 1 from public.signature_requests where repair_order_id = '50000000-0000-0000-0000-000000002001'
                  and signature_file_id = :'sig2' and signed_at is not null and signer_name = 'M. Dupont'),
          'L''ancienne signature reste conservée');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select isnt(public.request_repair_order_signature('50000000-0000-0000-0000-000000002001', 'email') ->> 'token', :'ro_token'::text,
            'Nouvelle signature demandée au client');

-- Signature prise au comptoir à la création
reset role;
update public.repair_orders set customer_signature_file_id = :'sig3' where id = '50000000-0000-0000-0000-000000002003';
update public.repair_orders set requested_work = 'Contrôle complet' where id = '50000000-0000-0000-0000-000000002003';
select ok(exists (select 1 from public.signature_requests where repair_order_id = '50000000-0000-0000-0000-000000002003'
                  and signature_file_id = :'sig3'), 'Signature du comptoir conservée aussi');

-- ---------------------------------------------------------------- Borne
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_repair_order_signature('50000000-0000-0000-0000-000000002003', 'kiosk') ->> 'id' as kiosk \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select public.kiosk_signature_json(:'kiosk') ->> 'fingerprint' as kiosk_seen \gset
select matches(:'kiosk_seen'::text, '^[0-9a-f]{64}$', 'La borne reçoit l''empreinte de l''OR affiché');
reset role;
update public.repair_orders set requested_work = 'Contrôle et freins' where id = '50000000-0000-0000-0000-000000002003';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');
select throws_ok(format($$ select public.kiosk_sign_repair_order(%L, 'M. Martin', %L, %L) $$, :'kiosk', :'sig3', :'kiosk_seen'),
                 'P0001', 'Le document a changé : revenez à la liste et ouvrez-le de nouveau', 'Borne : OR modifié, signature refusée');

-- ---------------------------------------------------------------- OR facturé
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_repair_order_signature('50000000-0000-0000-0000-000000002002', 'email') ->> 'token' as late_token \gset
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002002'::uuid]) as invoice \gset
insert into public.invoice_lines (invoice_id, line_type, description, unit_price, quantity) values (:'invoice', 'part', 'Huile', 50, 1);
select public.issue_invoice(:'invoice');
reset role;
select is((select status::text from public.signature_requests where public_token = :'late_token'), 'cancelled',
          'Facture émise : la demande de signature est annulée');
select is(public.public_get_document(:'late_token') ->> 'status', 'cancelled', 'Le lien l''indique au client');
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'late_token', :'sig3', pg_temp.seen(:'late_token')),
                 'P0001', 'Lien de signature expiré : contactez l''atelier', 'OR facturé : plus de signature');
update public.signature_requests set status = 'pending' where public_token = :'late_token';
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'late_token', :'sig3', pg_temp.seen(:'late_token')),
                 'P0001', 'OR facturé : il n''y a plus rien à signer', 'Même avec une demande encore ouverte');

-- ---------------------------------------------------------------- Contrat de location
insert into public.fleet_vehicles (id, plate, brand, model, category, daily_rate, mileage, license_category)
values ('90000000-0000-0000-0000-000000002001', 'GE-200-UV', 'Renault', 'Master', 'van', 95, 1000, 'B');
insert into public.rentals (id, kind, client_id, fleet_vehicle_id, departure_at, planned_return_at, rate_period, unit_price, periods)
values ('a0000000-0000-0000-0000-000000002001', 'rental', '20000000-0000-0000-0000-000000000001',
        '90000000-0000-0000-0000-000000002001', now() + interval '1 day', now() + interval '2 days', 'day', 95, 1);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_rental_signature('a0000000-0000-0000-0000-000000002001') ->> 'token' as rental_token \gset
reset role;
select pg_temp.seen(:'rental_token') as rental_seen \gset
update public.rentals set unit_price = 150 where id = 'a0000000-0000-0000-0000-000000002001';
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'rental_token', :'sig3', :'rental_seen'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer', 'Contrat modifié : signature refusée');
select is(public.public_sign_link(:'rental_token', 'M. Dupont', :'sig3', pg_temp.seen(:'rental_token')) ->> 'status', 'signed',
          'Page rechargée : contrat signé');

-- ---------------------------------------------------------------- Droits
select pg_temp.act_as_anon();
select throws_ok($$ select public.check_signature_link('x', 'x') $$, '42501', null, 'Vérification réservée aux Edge Functions');
select throws_ok($$ select public.public_sign_link('x', 'x', null, 'x') $$, '42501', null, 'Signature réservée aux Edge Functions');
select throws_ok($$ select public.kiosk_sign_repair_order(gen_random_uuid(), 'x', null, 'x') $$, '42501', null,
                 'Signature sur la borne réservée à son compte');

select * from finish();
rollback;
