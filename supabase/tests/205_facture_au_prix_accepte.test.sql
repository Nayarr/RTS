-- =============================================================================
-- Facture au prix et à la remise du devis accepté, une seule facture par ligne de devis, un seul OR par devis,
-- devis complémentaire clos avec la facture de son OR
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(23);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 0;
update public.clients set discount_percent = 10 where id = '20000000-0000-0000-0000-000000000001';

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at) values
  ('50000000-0000-0000-0000-000000002051', 'OR92051', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'in_progress', now()),
  ('50000000-0000-0000-0000-000000002052', 'OR92052', '30000000-0000-0000-0000-000000000001',
   '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'in_progress', now());
insert into public.ro_lines (id, repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price, order_status) values
  ('51000000-0000-0000-0000-000000002051', '50000000-0000-0000-0000-000000002051', 'done', 1, 'labor', 'Freins', 3, 1, null, null),
  ('51000000-0000-0000-0000-000000002052', '50000000-0000-0000-0000-000000002051', 'planned', 2, 'part', 'Disque', null, 2, 200, 'received'),
  ('51000000-0000-0000-0000-000000002053', '50000000-0000-0000-0000-000000002052', 'done', 1, 'labor', 'Freins', 3, 1, null, null),
  ('51000000-0000-0000-0000-000000002054', '50000000-0000-0000-0000-000000002052', 'planned', 2, 'part', 'Disque', null, 2, 200, 'received');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

-- ------------------------------------------------------------ Prix négociés au devis, sans remise
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002051') as q1 \gset
update public.quote_lines set unit_price = 50, discount_percent = 0 where quote_id = :'q1' and description = 'Freins';
update public.quote_lines set unit_price = 150, discount_percent = 0 where quote_id = :'q1' and description = 'Disque';
select public.set_quote_response(:'q1', 'accepted');
-- Pièce ajoutée à l'OR après l'accord
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price, order_status)
values ('50000000-0000-0000-0000-000000002051', 'planned', 3, 'part', 'Graisse', 1, 20, 'received');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002051']::uuid[]) as i1 \gset
select results_eq(
  format($$ select description, quantity, unit_price, discount_percent, net_ht from public.invoice_lines
            where invoice_id = %L order by position $$, :'i1'),
  $$ values ('Freins', 3.00::numeric, 50.00::numeric, 0.00::numeric, 150.00::numeric),
            ('Disque', 2.00, 150.00, 0.00, 300.00),
            ('Graisse', 1.00, 20.00, 10.00, 18.00) $$,
  'Prix et remise du devis accepté ; pièce ajoutée ensuite : son prix, remise du client');
-- Heures corrigées sur le brouillon : la facture part
update public.invoice_lines set quantity = 4 where invoice_id = :'i1' and description = 'Freins';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'Heures corrigées sur le brouillon : facture émise');

-- OR créé ensuite depuis ce devis : pièces déjà facturées
select public.create_repair_order_from_quote(:'q1') as r1 \gset
select throws_ok(format($$ select public.create_repair_order_from_quote(%L) $$, :'q1'),
                 'P0001', 'Un OR a déjà été créé pour ce devis', 'Un seul OR par devis fait depuis un OR');
update public.ro_lines set order_status = 'received' where repair_order_id = :'r1' and line_type = 'part';
select public.build_invoice_draft(array[:'r1']::uuid[]) as i2 \gset
select is((select net_ht from public.invoice_lines where invoice_id = :'i2' and description = 'Disque'), 300.00,
          'OR du devis : prix accepté, sans la remise du client');
select throws_like(format($$ select public.issue_invoice(%L) $$, :'i2'), '« Disque » vient d''un devis accepté et est déjà facturé (F%',
                   'Pièce du devis déjà facturée sur l''OR d''origine : émission refusée');
-- Après un avoir de toute la première facture, elle redevient facturable
insert into public.credit_notes (invoice_id, amount_ht, vat_rate, reason, number)
select id, total_ht, 20, 'Erreur', '' from public.invoices where id = :'i1';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i2'), 'Première facture annulée par un avoir : émission acceptée');

-- ------------------------------------------------------------ OR du devis créé d'abord : pas de doublon, facture groupée comprise
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002052') as q2 \gset
update public.quote_lines set unit_price = 150, discount_percent = 20 where quote_id = :'q2' and description = 'Disque';
select public.set_quote_response(:'q2', 'accepted');
select public.create_repair_order_from_quote(:'q2') as r2 \gset
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, quantity, unit_price)
values ('50000000-0000-0000-0000-000000002052', 'planned', 4, 'part', 'Nettoyant', 1, 5);
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002052', :'r2']::uuid[]) as g \gset
select results_eq(
  format($$ select repair_order_id, net_ht from public.invoice_lines where invoice_id = %L and description = 'Disque' $$, :'g'),
  format($$ values (%L::uuid, 240.00::numeric) $$, :'r2'),
  'Facture groupée : la pièce du devis une seule fois, sur l''OR du devis');
select is((select count(*)::int from public.invoice_lines where invoice_id = :'g' and description = 'Nettoyant'), 1,
          'Pièce hors devis de l''OR d''origine : toujours facturée');
select is((select count(*)::int from public.invoice_lines where invoice_id = :'g' and description = 'Freins'), 1,
          'Travaux faits avant le devis : toujours facturés sur l''OR d''origine');
-- Brouillon préparé avant ce contrôle : même pièce sur les deux OR
insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, unit_price, quantity, vat_rate, source_ro_line_id)
values (:'g', '50000000-0000-0000-0000-000000002052', 3002, 'part', 'Disque', 200, 2, 20, '51000000-0000-0000-0000-000000002054');
update public.ro_lines set order_status = 'received' where repair_order_id in ('50000000-0000-0000-0000-000000002052', :'r2') and line_type = 'part';
select throws_like(format($$ select public.issue_invoice(%L) $$, :'g'), '%déjà facturé (deux OR de cette facture)%',
                   'Même ligne de devis sur deux OR d''une facture : refusée');
delete from public.invoice_lines where invoice_id = :'g' and position = 3002;
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'g'), 'Ligne en double retirée : facture émise');

-- ------------------------------------------------------------ Devis libre : un seul OR, prix corrigé sur l'OR gardé
select id as q3 from public.create_quote('Transports Dupont', 'AB-205-CD', 'pl') \gset
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate) values
  (:'q3', 'planned', 1, 'labor', 'Vidange', 2, 80, 20), (:'q3', 'planned', 2, 'part', 'Filtre', 1, 100, 20);
select public.set_quote_response(:'q3', 'refused');
select throws_ok(format($$ select public.create_repair_order_from_quote(%L) $$, :'q3'),
                 'P0001', 'Devis refusé : rouvre-le avant de créer l''OR', 'Devis refusé : pas d''OR');
select public.set_quote_response(:'q3', 'in_progress');
select public.set_quote_response(:'q3', 'accepted');
select public.create_repair_order_from_quote(:'q3') as r3 \gset
select throws_ok(format($$ select public.create_repair_order_from_quote(%L) $$, :'q3'),
                 'P0001', 'Un OR a déjà été créé pour ce devis', 'Un seul OR par devis libre');
update public.ro_lines set unit_price = 90 where repair_order_id = :'r3' and description = 'Filtre';
select public.build_invoice_draft(array[:'r3']::uuid[]) as i3 \gset
select results_eq(
  format($$ select description, quantity, unit_price, discount_percent from public.invoice_lines where invoice_id = %L order by position $$, :'i3'),
  $$ values ('Vidange', 2.00::numeric, 80.00::numeric, 0.00::numeric), ('Filtre', 1.00, 90.00, 0.00) $$,
  'Prix corrigé par le bureau sur l''OR du devis : gardé, sans remise ajoutée');

-- ------------------------------------------------------------ Devis complémentaire accepté en partie
reset role;
set local session_replication_role = replica;
insert into public.quotes (id, client_id, vehicle_id, vehicle_type, status, number, parent_quote_id, complement_repair_order_id, public_token)
values ('70000000-0000-0000-0000-000000002054', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'sent', 'DV92054-1', :'q3', :'r3', null),
       ('70000000-0000-0000-0000-000000002055', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'in_progress', null, :'q3', :'r3', null);
insert into public.quote_lines (id, quote_id, section, position, line_type, description, quantity, unit_price, vat_rate) values
  ('80000000-0000-0000-0000-00000000205a', '70000000-0000-0000-0000-000000002054', 'planned', 1, 'part', 'Durite', 1, 40, 20),
  ('80000000-0000-0000-0000-00000000205b', '70000000-0000-0000-0000-000000002054', 'planned', 2, 'part', 'Collier', 1, 10, 20),
  ('80000000-0000-0000-0000-00000000205c', '70000000-0000-0000-0000-000000002055', 'planned', 1, 'part', 'Joint', 1, 10, 20);
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
delete from public.invoices where id = :'i3';
select lives_ok($$ select public.record_complementary_response('70000000-0000-0000-0000-000000002054', 'phone', 'M. Dupont', now(),
                     '{"80000000-0000-0000-0000-00000000205a": "accepted", "80000000-0000-0000-0000-00000000205b": "refused"}') $$,
                'OR pas facturé : réponse ligne par ligne');
select public.build_invoice_draft(array[:'r3']::uuid[]) as i4 \gset
select results_eq(
  format($$ select description, unit_price, discount_percent from public.invoice_lines
            where invoice_id = %L and line_type = 'part' order by position $$, :'i4'),
  $$ values ('Filtre', 90.00::numeric, 0.00::numeric), ('Durite', 40.00, 0.00) $$,
  'Accord partiel : la ligne acceptée au prix du devis, pas la refusée');
update public.ro_lines set order_status = 'received' where repair_order_id = :'r3' and line_type = 'part';
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i4'), 'Accord partiel : facture émise');

-- ------------------------------------------------------------ OR facturé : devis complémentaire clos
select throws_like($$ select public.share_quote('70000000-0000-0000-0000-000000002055') $$, '%déjà facturé%',
                   'OR facturé : envoi du devis complémentaire refusé');
select throws_like($$ select public.set_quote_response('70000000-0000-0000-0000-000000002055', 'accepted') $$, '%déjà facturé%',
                   'OR facturé : accord refusé');
select throws_like($$ select public.set_quote_response('70000000-0000-0000-0000-000000002055', 'refused') $$, '%déjà facturé%',
                   'OR facturé : refus non enregistré');
select is((select status::text from public.quotes where id = '70000000-0000-0000-0000-000000002055'), 'in_progress',
          'Statut du devis inchangé');
reset role;
select is(has_function_privilege('authenticated', 'public.accepted_quote_terms(uuid)', 'execute')
          or has_function_privilege('authenticated', 'public.quote_line_billed_twice(uuid)', 'execute')
          or has_function_privilege('authenticated', 'public.ro_line_moved_by_quote(uuid)', 'execute'), false,
          'Fonctions internes : pas d''accès par l''API');
select is((select count(*)::int from public.repair_orders where origin_quote_id in (:'q1', :'q2', :'q3')), 3, 'Trois devis, trois OR');

select * from finish();
rollback;
