-- =============================================================================
-- Location de parking : contrat, brouillons mensuels, reconduction, arrêt, signature, particulier
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(64);

\ir helpers/fixtures.psql

insert into public.clients (id, kind, first_name, last_name, name, email)
values ('20000000-0000-0000-0000-000000000229', 'individual', 'Julie', 'Martin', '', 'julie@exemple.fr');
select public.paris_date(now()) as today \gset
\set terms '[{"title": "Objet", "paragraphs": ["Location de places."]}]'
create function pg_temp.new_contract(p_client uuid, p_start date, p_months integer, p_lines jsonb) returns uuid
language sql as $$
  select public.create_parking_contract(p_client, p_start, p_months, '19 rue du Test, 95190 Goussainville', null, 0,
                                        p_lines, '[{"title": "Objet", "paragraphs": ["Location de places."]}]');
$$;
create function pg_temp.drafts(p_id uuid) returns bigint language sql security definer as $$
  select count(*) from public.invoices where parking_contract_id = p_id;
$$;

-- ---------------------------------------------------------------- Périodes
select is(public.parking_period_start('2027-01-31', 1), '2027-02-28'::date, 'Début un 31 : dernier jour de février');
select is(public.parking_period_start('2027-01-31', 2), '2027-03-31'::date, 'Puis de nouveau le 31 : pas de décalage');
select is(public.parking_period_index('2027-01-31', '2027-02-27'), 0, 'Veille de l''échéance : première période');
select is(public.parking_period_index('2027-01-31', '2027-02-28'), 1, 'Échéance : deuxième période');
select is(public.parking_period_index('2027-01-31', '2027-01-30'), -1, 'Avant le début : aucune période');

-- ---------------------------------------------------------------- Droits
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok(format($$ select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', %L, null, '[{"quantity": 1, "unit_price": 100}]') $$, :'today'),
                 '42501', null, 'Technicien : pas de contrat');
select is((select count(*) from public.parking_contracts), 0::bigint, 'Technicien : rien à lire');

-- ---------------------------------------------------------------- Création, mois par mois
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok(format($$ select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', %L, null, '[]') $$, :'today'),
                 '22023', 'Ajoute au moins une place', 'Au moins une ligne');
select throws_ok(format($$ select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', %L, null, '[{"quantity": 0, "unit_price": 100}]') $$, :'today'),
                 '22023', null, 'Nombre de places supérieur à 0');
select throws_ok(format($$ select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', %L, null, '[{"quantity": 1, "unit_price": 0}]') $$, :'today'),
                 '22023', null, 'Prix supérieur à 0');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', :'today', null,
  '[{"label": "Entrée", "quantity": 1, "unit_price": 100}, {"label": "Fond", "quantity": 1, "unit_price": 250}]') as c1 \gset
select matches((select number from public.parking_contracts where id = :'c1'), '^PK\d{5}$', 'Numéro PK');
select results_eq(format($$ select places, monthly_ht, status, drafts from public.v_parking_contracts_overview where id = %L $$, :'c1'),
                  $$ values (2, 350.00::numeric, 'active', 1) $$, 'Un prix par place : total du mois, première facture à valider');
select id as i1 from public.invoices where parking_contract_id = :'c1' \gset
select results_eq(format($$ select status::text, number, service_date from public.invoices where id = %L $$, :'i1'),
                  format($$ values ('draft', null::text, %L::date) $$, :'today'), 'Facture en brouillon, jamais émise toute seule');
select results_eq(format($$ select unit_price, quantity, vat_rate from public.invoice_lines where invoice_id = %L order by position $$, :'i1'),
                  $$ values (100.00::numeric, 1::numeric, 20.00::numeric), (250.00, 1, 20.00) $$,
                  'Une ligne par prix, TVA 20 %, sans « Fournitures et recyclage »');
select ok((select description from public.invoice_lines where invoice_id = :'i1' and position = 0) like 'Location de place de parking · Entrée%Période du%contrat PK%',
          'La période et le contrat sont écrits sur la facture');
select throws_ok($$ select public.bill_parking_contracts() $$, '42501', null, 'La facturation n''est pas appelable depuis l''appli');
select throws_ok(format($$ update public.parking_contracts set deposit = 5 where id = %L $$, :'c1'), '42501', null,
                 'Pas d''écriture directe dans la table');

-- ---------------------------------------------------------------- Tacite reconduction
reset role;
select is(public.bill_parking_contracts(:'c1'), 0, 'Même jour : rien de plus');
select is(public.bill_parking_contracts(:'c1', public.parking_period_start(:'today', 1) - 1), 0, 'Veille de l''échéance : rien');
select is(public.bill_parking_contracts(:'c1', public.parking_period_start(:'today', 1)), 1, 'Mois suivant : nouveau brouillon');
select is(public.bill_parking_contracts(:'c1', public.parking_period_start(:'today', 1)), 0, 'Rejoué : pas de doublon');
select is(public.bill_parking_contracts(:'c1', public.parking_period_start(:'today', 4)), 3, 'Tâche en retard : les mois manquants sont préparés');
select is((select count(*) from public.notifications where link in (select '/factures/' || id from public.invoices where parking_contract_id = :'c1')
           and recipient_role = 'reception'), 5::bigint, 'La réception est prévenue de chaque facture');

-- ---------------------------------------------------------------- Durée fixée
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000002', :'today', 3, '[{"quantity": 5, "unit_price": 100}]') as c2 \gset
select is((select end_date from public.v_parking_contracts_overview where id = :'c2'),
          public.parking_period_start(:'today', 3) - 1, 'Trois mois : fin calculée');
reset role;
select is(public.bill_parking_contracts(:'c2', :'today'::date + 400), 2, 'Trois factures en tout, aucune reconduction');
select is((select sum(unit_price * quantity) from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
           where i.parking_contract_id = :'c2'), 1500.00::numeric, '5 places à 100 € pendant 3 mois');
select is((select next_invoice_on from public.v_parking_contracts_overview where id = :'c2'), null, 'Plus de facture ensuite');

-- ---------------------------------------------------------------- Contrat commencé avant sa saisie
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000002', public.parking_period_start(:'today', -5), null, '[{"quantity": 1, "unit_price": 80}]') as c3 \gset
select is(pg_temp.drafts(:'c3'), 1::bigint, 'Commencé il y a 5 mois : seule la période en cours est facturée');
select is((select renewals from public.v_parking_contracts_overview where id = :'c3'), 5, 'Déjà reconduit 5 fois');
select throws_ok(format($$ select pg_temp.new_contract('20000000-0000-0000-0000-000000000002', %L, 3, '[{"quantity": 1, "unit_price": 80}]') $$, :'today'::date - 200),
                 '22023', null, 'Durée déjà terminée : refusé');

-- ---------------------------------------------------------------- Arrêt
select throws_ok(format($$ select public.stop_parking_contract(%L, %L) $$, :'c3', :'today'::date - 1), '22023', null, 'Pas de fin dans le passé');
select throws_ok(format($$ select public.stop_parking_contract(%L, %L) $$, :'c2', :'today'::date + 300), '22023', null, 'Pas au-delà de la durée fixée');
select lives_ok(format($$ select public.stop_parking_contract(%L, public.parking_period_start(%L, 1) - 1, 'Départ') $$, :'c3', :'today'), 'Arrêt en fin de période');
select is((select next_invoice_on from public.v_parking_contracts_overview where id = :'c3'), null, 'Arrêté : plus de prochaine facture');
reset role;
select is(public.bill_parking_contracts(:'c3', :'today'::date + 90), 0, 'Arrêté : plus de brouillon');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.stop_parking_contract(:'c3', null);
select isnt((select next_invoice_on from public.v_parking_contracts_overview where id = :'c3'), null, 'Arrêt annulé : le contrat continue');

-- ---------------------------------------------------------------- Client étranger
reset role;
update public.clients set country = 'BE', vat_number = 'BE0123456749', vat_status = 'valid' where id = '20000000-0000-0000-0000-000000000002';
select public.bill_parking_contracts(:'c3', public.parking_period_start(:'today', 1));
select is((select bool_or(vat_exempt) from public.invoices where parking_contract_id = :'c3'), false,
          'Parking en France : TVA française même pour un client étranger');

-- ---------------------------------------------------------------- Signature en ligne
select pg_temp.fake_file('signature') as sig \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_parking_signature(:'c1') ->> 'token' as token \gset
select is(public.request_parking_signature(:'c1') ->> 'token', :'token'::text, 'Lien encore valable : repris');
select pg_temp.act_as_anon();
select results_eq(format($$ select d ->> 'type', d ->> 'status', d -> 'tenant' ->> 'name', jsonb_array_length(d -> 'lines'), jsonb_array_length(d -> 'terms')
                            from public.public_get_document(%L) d $$, :'token'),
                  $$ values ('parking_signature', 'pending', 'Transports Dupont', 2, 1) $$, 'Le client lit tout le contrat');
select public.public_get_document(:'token') ->> 'fingerprint' as seen \gset
select throws_ok(format($$ select public.public_end_parking_contract(%L, 'terminate', 'X', 'x@y.fr') $$, :'token'), 'P0002', null,
                 'Contrat pas encore signé : rien à résilier');
reset role;
update public.parking_contract_lines set unit_price = 300 where contract_id = :'c1' and position = 1;
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'token', :'sig', :'seen'),
                 'P0001', 'Le document a changé, rechargez la page pour le relire avant de signer', 'Prix changé entre-temps : signature refusée');
select is(public.public_sign_link(:'token', 'M. Dupont', :'sig', public.public_get_document(:'token') ->> 'fingerprint') ->> 'status',
          'signed', 'Contrat signé');
select throws_ok(format($$ select public.public_sign_link(%L, 'M. Dupont', %L, %L) $$, :'token', :'sig', :'seen'),
                 'P0001', 'Ce contrat est déjà signé', 'Une seule signature');
select matches((select fingerprint from public.parking_contract_signatures where contract_id = :'c1'), '^[0-9a-f]{64}$', 'Empreinte gardée');
select throws_ok($$ update public.parking_contract_signatures set signer_name = 'Autre' $$, '42501', null, 'La preuve ne se modifie pas');
select throws_ok($$ delete from public.parking_contract_signatures $$, '42501', null, 'La preuve ne se supprime pas');

-- Le document signé reste figé, même si l'entreprise ou le client change
update public.clients set name = 'Dupont Nouveau' where id = '20000000-0000-0000-0000-000000000001';
select is(public.public_get_document(:'token') -> 'tenant' ->> 'name', 'Transports Dupont', 'Document signé figé');

-- ---------------------------------------------------------------- Avenant
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok(format($$ select public.request_parking_signature(%L) $$, :'c1'), 'P0001', 'Le client a déjà signé ce contrat', 'Déjà signé');
select public.update_parking_contract(:'c1', 'AB-123-CD', '[{"quantity": 3, "unit_price": 120}]', :'terms');
select results_eq(format($$ select revision, signed_at, monthly_ht, effective_on from public.v_parking_contracts_overview where id = %L $$, :'c1'),
                  format($$ values (2, null::timestamptz, 360.00::numeric, public.parking_period_start(%L, 5)) $$, :'today'),
                  'Places modifiées : avenant à signer, applicable à la prochaine facture');
select is((select sum(unit_price * quantity) from public.invoice_lines where invoice_id = :'i1'), 350.00::numeric, 'Brouillon déjà préparé inchangé');
reset role;
select is((select document -> 'lines' -> 1 ->> 'unit_price' from public.parking_contract_signatures where contract_id = :'c1' and revision = 1),
          '300.00', 'Première version signée conservée');
select public.bill_parking_contracts(:'c1', public.parking_period_start(:'today', 5));
select is((select sum(l.unit_price * l.quantity) from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
           where i.parking_contract_id = :'c1' and i.parking_period_start = public.parking_period_start(:'today', 5)), 360.00::numeric,
          'Prochaine facture au nouveau prix');

-- ---------------------------------------------------------------- Particulier : rétractation et résiliation
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000229', :'today', null, '[{"quantity": 1, "unit_price": 90}]') as p1 \gset
select pg_temp.new_contract('20000000-0000-0000-0000-000000000229', :'today', null, '[{"quantity": 1, "unit_price": 90}]') as p2 \gset
select public.request_parking_signature(:'p1') ->> 'token' as t1 \gset
select public.request_parking_signature(:'p2') ->> 'token' as t2 \gset
reset role;
select public.public_sign_link(:'t1', 'Julie Martin', :'sig', public.public_get_document(:'t1') ->> 'fingerprint');
select public.public_sign_link(:'t2', 'Julie Martin', :'sig', public.public_get_document(:'t2') ->> 'fingerprint');
select ok((public.public_get_document(:'t1') -> 'live' ->> 'withdraw_until')::date >= :'today'::date + 14, 'Quatorze jours pour se rétracter');
select is(public.public_get_document(:'token') -> 'live' ->> 'withdraw_until', null, 'Professionnel : pas de rétractation');
select pg_temp.act_as_anon();
select throws_ok(format($$ select public.public_end_parking_contract(%L, 'withdraw', 'Julie', 'pas-un-mail') $$, :'t1'), '22023', null, 'E-mail vérifié');
select is((public.public_end_parking_contract(:'t1', 'withdraw', 'Julie Martin', 'julie@exemple.fr') ->> 'end_on')::date, :'today'::date,
          'Rétractation : fin le jour même');
reset role;
select is((select l.unit_price from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where i.parking_contract_id = :'p1'),
          round(90 * 1.0 / (public.parking_period_start(:'today', 1) - :'today'::date), 2), 'Brouillon ajusté : un seul jour dû');
select pg_temp.act_as_anon();
select public.public_end_parking_contract(:'t2', 'terminate', 'Julie Martin', 'julie@exemple.fr') ->> 'end_on' as ended \gset
select is(:'ended'::date, (:'today'::date + interval '1 month')::date - 1, 'Résiliation : fin du premier mois');
select throws_ok(format($$ select public.public_end_parking_contract(%L, 'terminate', 'Julie', 'julie@exemple.fr') $$, :'t2'), 'P0001', null, 'Une seule fois');
select throws_ok(format($$ select public.public_end_parking_contract(%L, 'terminate', 'Dupont', 'a@b.fr') $$, :'token'), 'P0001', null,
                 'Professionnel : pas de résiliation en ligne');
reset role;
-- Particulier : dernier mois au nombre de jours
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000229', :'today', null, '[{"quantity": 1, "unit_price": 90}]') as p3 \gset
select public.stop_parking_contract(:'p3', public.parking_period_start(:'today', 1) + 9);
reset role;
select public.bill_parking_contracts(:'p3', public.parking_period_start(:'today', 1));
select is((select l.unit_price from public.invoice_lines l join public.invoices i on i.id = l.invoice_id
           where i.parking_contract_id = :'p3' order by i.parking_period_start desc limit 1),
          round(90 * 10.0 / (public.parking_period_start(:'today', 2) - public.parking_period_start(:'today', 1)), 2),
          'Particulier : dix jours facturés sur le dernier mois');

-- Arrêt pendant un mois déjà préparé, places changées entre-temps, puis arrêt annulé
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000229', :'today', null, '[{"quantity": 2, "unit_price": 90}]') as p4 \gset
select public.update_parking_contract(:'p4', null, '[{"quantity": 2, "unit_price": 200}]', :'terms');
select public.stop_parking_contract(:'p4', :'today'::date + 9);
select is((select l.unit_price from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where i.parking_contract_id = :'p4'),
          round(90 * 10.0 / (public.parking_period_start(:'today', 1) - :'today'::date), 2), 'Arrêt : dix jours, au prix du mois en cours');
select public.stop_parking_contract(:'p4', null);
select is((select l.unit_price from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where i.parking_contract_id = :'p4'),
          90.00::numeric, 'Arrêt annulé : mois entier');
select pg_temp.new_contract('20000000-0000-0000-0000-000000000001', :'today', null, '[{"quantity": 1, "unit_price": 90}]') as q1 \gset
select public.stop_parking_contract(:'q1', :'today'::date + 9);
select is((select l.unit_price from public.invoice_lines l join public.invoices i on i.id = l.invoice_id where i.parking_contract_id = :'q1'),
          90.00::numeric, 'Professionnel : le mois commencé reste dû en entier');

select * from finish();
rollback;
