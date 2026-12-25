-- =============================================================================
-- Facture libre (sans OR ni véhicule) : direction seule, même par l'API ; cycle complet, stock des pneus,
-- statistiques et rentabilité par client
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(49);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr'),
  ('00000000-0000-0000-0000-0000000000f2', 'deux.roles@test.fr');
insert into public.profiles (id, email, full_name, role, roles) values
  ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Comptable', 'accountant', '{accountant}'),
  ('00000000-0000-0000-0000-0000000000f2', 'deux.roles@test.fr', 'Deux rôles', 'reception', '{reception,accountant}');
insert into public.clients (id, name, archived_at) values ('20000000-0000-0000-0000-000000000232', 'Client Archivé', now());
update public.company_settings set supplies_fee_ht = 15;
-- Stock et statistiques : seulement ce test
delete from public.tire_movements;
delete from public.tires;
delete from public.tire_lines;

create temporary table t_ctx (key text primary key, id uuid);
grant all on t_ctx to authenticated;
create function pg_temp.ctx(p_key text) returns uuid language sql as $$ select id from t_ctx where key = p_key $$;

-- ---------------------------------------------------------------- Création : direction seule
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501',
                 'Seule la direction crée une facture sans véhicule', 'Réception refusée');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');  -- comptable
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501',
                 'Seule la direction crée une facture sans véhicule', 'Comptable refusé');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f2');  -- réception et comptable
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501', null,
                 'Compte à deux rôles refusé, vue réception');
select public.set_active_role('accountant');
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501', null,
                 'Compte à deux rôles refusé, vue comptable');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicienne
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501', null,
                 'Technicien refusé');
select pg_temp.act_as_anon();
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000001') $$, '42501', null,
                 'Visiteur refusé');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
insert into t_ctx select 'free', public.create_free_invoice('20000000-0000-0000-0000-000000000001');
select results_eq(
  $$ select status::text, client_id, vehicle_label, mileage, cardinality(repair_order_ids)
     from public.v_invoices_overview where id = pg_temp.ctx('free') $$,
  $$ values ('draft', '20000000-0000-0000-0000-000000000001'::uuid, null::text, null::integer, 0) $$,
  'Direction : brouillon sans OR ni véhicule');
select is_empty($$ select 1 from public.invoice_lines where invoice_id = pg_temp.ctx('free') $$,
                'Brouillon vide : « Fournitures et recyclage » n''est pas ajoutée d''office');
select ok(public.invoice_is_free(pg_temp.ctx('free')), 'Reconnue comme facture libre');
select throws_like($$ select public.issue_invoice(pg_temp.ctx('free')) $$, '%vide%', 'Vide, elle ne s''émet pas');

-- Client par son nom, double envoi
insert into t_ctx select 'named', public.create_free_invoice(p_client_name => 'transports  DUPONT');
select is((select client_id from public.invoices where id = pg_temp.ctx('named')),
          '20000000-0000-0000-0000-000000000001'::uuid, 'Client retrouvé par son nom');
insert into t_ctx select 'new', public.create_free_invoice(null, ' Client Comptoir ', 'e2320000-0000-0000-0000-000000000001');
select is((select c.name from public.invoices i join public.clients c on c.id = i.client_id where i.id = pg_temp.ctx('new')),
          'Client Comptoir', 'Client inconnu : fiche créée');
select is(public.create_free_invoice(null, 'Client Comptoir', 'e2320000-0000-0000-0000-000000000001'), pg_temp.ctx('new'),
          'Même saisie envoyée deux fois : un seul brouillon');
select throws_ok($$ select public.create_free_invoice() $$, '22023', 'Indique le client', 'Client obligatoire');
select throws_ok($$ select public.create_free_invoice('20000000-0000-0000-0000-0000000009ff') $$, 'P0002',
                 'Client introuvable', 'Client inexistant');
select throws_like($$ select public.create_free_invoice('20000000-0000-0000-0000-000000000232') $$, 'Client archivé%',
                   'Client archivé refusé');

-- ---------------------------------------------------------------- Écriture directe par l'API
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ insert into public.invoices (client_id) values ('20000000-0000-0000-0000-000000000001') $$, '42501',
                 'Seule la direction crée une facture sans véhicule', 'Réception : pas de facture créée en direct');
select throws_ok($$ insert into public.invoices (client_id, vehicle_label) values ('20000000-0000-0000-0000-000000000001', 'AB-123-CD') $$,
                 '42501', null, 'Réception : ni avec une fausse plaque');
select throws_ok($$ select public.duplicate_invoice(pg_temp.ctx('free')) $$, '42501',
                 'Seule la direction crée une facture sans véhicule', 'Réception : pas de copie d''une facture libre');

insert into t_ctx select 'ro', id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins');
insert into t_ctx select 'order', public.build_invoice_draft(array[pg_temp.ctx('ro')]);
select throws_ok($$ delete from public.invoice_repair_orders where invoice_id = pg_temp.ctx('order') $$, '42501',
                 'Seule la direction détache une facture de son OR', 'Réception : l''OR reste rattaché');
select throws_ok($$ update public.invoice_repair_orders set invoice_id = pg_temp.ctx('free')
                    where invoice_id = pg_temp.ctx('order') $$, '42501', null, 'Réception : ni déplacé');
select throws_ok($$ update public.invoices set vehicle_label = null where id = pg_temp.ctx('order') $$, '42501',
                 'Seule la direction change le client ou le véhicule d''une facture', 'Réception : véhicule gardé');
select throws_ok($$ update public.invoices set client_id = '20000000-0000-0000-0000-000000000002'
                    where id = pg_temp.ctx('order') $$, '42501', null, 'Réception : client gardé');
select lives_ok($$ update public.invoices set service_date = '2026-12-01', vat_exempt_mention = 'x'
                   where id = pg_temp.ctx('order') $$, 'Réception : date et mention toujours modifiables');

-- Créations existantes de la réception
insert into t_ctx select 'copy', public.duplicate_invoice(pg_temp.ctx('order'));
select is((select count(*) from public.invoice_repair_orders where invoice_id = pg_temp.ctx('copy')), 1::bigint,
          'Réception : une facture d''OR se duplique toujours');
select lives_ok($$ delete from public.invoices where id in (pg_temp.ctx('copy'), pg_temp.ctx('order')) $$,
                'Réception : un brouillon d''OR se supprime toujours');
select is((select count(*) from public.invoice_repair_orders where repair_order_id = pg_temp.ctx('ro')), 0::bigint,
          'Ses liens partent avec lui');
insert into t_ctx select 'parking', public.build_parking_invoice_draft(pg_temp.ctx('ro'), '2026-12-01', '2026-12-05');
insert into t_ctx select 'parking_copy', public.duplicate_invoice(pg_temp.ctx('parking'));
select is((select vehicle_label from public.invoices where id = pg_temp.ctx('parking_copy')), 'AB-123-CD',
          'Réception : stationnement facturé et dupliqué, sur son véhicule');

-- ---------------------------------------------------------------- Lignes, émission, stock
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
insert into t_ctx select 'tire', public.add_tires('pl', '31580225', 'avant', 'Michelin', 'X Multi Z', 'neuf', 8, 300, 400);
insert into public.invoice_lines (invoice_id, position, line_type, description, quantity, unit_price, purchase_price, part_id)
select pg_temp.ctx('free'), 0, 'part', 'Pneu Michelin 315/80 R22.5', 2, 400, 300, part_id
from public.tires where id = pg_temp.ctx('tire');
insert into public.invoice_lines (invoice_id, position, line_type, description, quantity, unit_price, purchase_price, discount_percent, vat_rate)
values (pg_temp.ctx('free'), 1, 'consumable', 'Huile moteur 15W40 (litre)', 10, 8, 5, 10, 20),
       (pg_temp.ctx('free'), 2, 'consumable', 'Fournitures et recyclage', 1, 15, null, 0, 20),
       (pg_temp.ctx('free'), 3, 'labor', 'Main d''œuvre comptoir', 1, 90, null, 0, 10);
select is((select reserved_qty from public.v_tire_lots where id = pg_temp.ctx('tire')), 2, 'Pneus réservés par le brouillon');
select matches(public.issue_invoice(pg_temp.ctx('free')), '^F\d+$', 'Facture émise');
select results_eq(
  $$ select total_ht, total_vat, total_ttc, vehicle_label, mileage, service_date from public.invoices where id = pg_temp.ctx('free') $$,
  -- 800 + 72 + 15 à 20 % ; 90 à 10 %
  $$ values (977.00::numeric, 186.40::numeric, 1163.40::numeric, null::text, null::integer, public.paris_date(now())) $$,
  'Totaux, remise et deux taux de TVA ; prestation datée du jour');
select results_eq(
  $$ select stock_qty, reserved_qty from public.v_tire_lots where id = pg_temp.ctx('tire') $$,
  $$ values (6, 0) $$, 'Pneus sortis du stock à l''émission');
select results_eq(
  $$ select quantity, repair_order_id, unit_sale_price from public.tire_movements
     where invoice_id = pg_temp.ctx('free') and reason = 'sale' $$,
  $$ values (-2, null::uuid, 400.00::numeric) $$, 'Vente tracée sans OR');

-- ---------------------------------------------------------------- Facture en ligne, envoi, relance, paiement
select public.share_invoice(pg_temp.ctx('free')) as token \gset
select pg_temp.act_as_anon();
select results_eq(
  format($$ select d ->> 'type', d -> 'vehicle_label', jsonb_array_length(d -> 'lines'), (d ->> 'balance_due')::numeric
            from public.public_get_document(%L) d $$, :'token'),
  $$ values ('invoice', 'null'::jsonb, 4, 1163.40::numeric) $$, 'Facture en ligne lisible, sans véhicule');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select lives_ok($$ insert into public.client_messages (invoice_id, message_type, channel, recipient, body)
                   values (pg_temp.ctx('free'), 'invoice_link', 'email', 'compta@dupont.fr', 'Facture') $$,
                'Envoi noté');
select lives_ok($$ select public.record_invoice_reminder(pg_temp.ctx('free')) $$, 'Relance notée');
select lives_ok($$ insert into public.payments (invoice_id, amount_ttc, method, paid_on)
                   values (pg_temp.ctx('free'), 163.40, 'card', public.paris_date(now())) $$, 'Paiement encaissé');
select results_eq(
  $$ select balance_due, payment_status from public.v_invoices_overview where id = pg_temp.ctx('free') $$,
  $$ values (1000.00::numeric, 'partial'::text) $$, 'Reste dû à jour');

-- ---------------------------------------------------------------- Statistiques
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select results_eq(
  $$ select labor_ht, parts_ht, parts_margin_ht, total_ht
     from public.period_documents(public.paris_date(now()), public.paris_date(now()) + 1) where invoice_id = pg_temp.ctx('free') $$,
  -- Marge : pneus 200, huile 72 - 50, fournitures 15
  $$ values (90.00::numeric, 887.00::numeric, 237.00::numeric, 977.00::numeric) $$,
  'CA main d''œuvre et pièces de la période');
select results_eq(
  $$ select client_name, vehicle_id, plate, ro_count, labor_ht, parts_ht, parts_margin_ht, worked_hours, client_unpaid_ttc
     from public.profitability_report(public.paris_date(now()), public.paris_date(now()) + 1)
     where client_id = '20000000-0000-0000-0000-000000000001' $$,
  $$ values ('Transports Dupont', null::uuid, 'Sans véhicule', 0::bigint, 90::numeric, 887::numeric, 237::numeric, 0::numeric,
             1000::numeric) $$,
  'Rentabilité du client : ligne « Sans véhicule »');
select is_empty(
  $$ select 1 from public.profitability_report('2020-01-01', '2020-01-02') where vehicle_id is null $$,
  'Hors période : rien');

-- ---------------------------------------------------------------- Copie, avoir, journal fiscal
insert into t_ctx select 'free_copy', public.duplicate_invoice(pg_temp.ctx('free'));
select results_eq(
  $$ select count(*), sum(net_ht) from public.invoice_lines where invoice_id = pg_temp.ctx('free_copy') $$,
  $$ values (4::bigint, 977.00::numeric) $$, 'Direction : copie avec les mêmes lignes, sans doublon de fournitures');
select lives_ok($$ delete from public.invoices where id = pg_temp.ctx('free_copy') $$, 'Copie supprimée');

select lives_ok($$ insert into public.credit_notes (invoice_id, number, amount_ht, vat_rate, reason, restock_tires)
                   values (pg_temp.ctx('free'), '', 887, 20, 'Retour', true) $$, 'Avoir partiel (part à 20 %)');
select is((select stock_qty from public.v_tire_lots where id = pg_temp.ctx('tire')), 6, 'Avoir partiel : stock inchangé');
select lives_ok($$ insert into public.credit_notes (invoice_id, number, amount_ht, vat_rate, reason, restock_tires)
                   values (pg_temp.ctx('free'), '', 90, 10, 'Retour', true) $$, 'Avoir du reste (part à 10 %)');
select is((select stock_qty from public.v_tire_lots where id = pg_temp.ctx('tire')), 8, 'Tout annulé : pneus remis en stock');
select is_empty(
  $$ select 1 from public.profitability_report() where client_id = '20000000-0000-0000-0000-000000000001' $$,
  'Facture annulée : plus dans la rentabilité');
reset role;
select results_eq(
  $$ select s ->> 'numero', s -> 'vehicule' from (select public.fiscal_invoice_snapshot(pg_temp.ctx('free')) as s) x $$,
  $$ select number, 'null'::jsonb from public.invoices where id = pg_temp.ctx('free') $$,
  'Journal fiscal : facture inscrite sans véhicule');

select * from finish();
rollback;
