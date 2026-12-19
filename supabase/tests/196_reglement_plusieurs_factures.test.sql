-- =============================================================================
-- Règlement réparti sur plusieurs factures : 5 factures de 20 000 € réglées par des virements de
-- 30 000, 30 000, 30 000 et 10 000 €, contrôles de la répartition et annulation du virement entier
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr');
insert into public.profiles (id, email, full_name, role)
values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Comptable', 'accountant');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

select client_id as client from public.vehicles where id = '30000000-0000-0000-0000-000000000001' \gset
insert into public.clients (id, name) values ('20000000-0000-0000-0000-000000000196', 'Autre client 196');

-- Factures émises de 20 000 € TTC (la sixième est à un autre client)
reset role;
create function pg_temp.facture(p_n integer, p_client uuid) returns uuid language plpgsql as $$
declare v_id uuid := ('60000000-0000-0000-0000-00000000196' || p_n)::uuid;
begin
  insert into public.invoices (id, client_id, client_name, client_address, vehicle_label)
  values (v_id, p_client, 'Client', '1 rue du Test', 'AA-196-AA');
  insert into public.invoice_lines (invoice_id, position, line_type, description, quantity, unit_price, vat_rate)
  values (v_id, 1, 'part', 'Moteur', 1, 20000, 0);
  return v_id;
end $$;
select pg_temp.facture(n, case when n = 6 then '20000000-0000-0000-0000-000000000196'::uuid else :'client'::uuid end)
from generate_series(1, 6) n;
select set_config('rts.test_client', :'client', true);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
update public.clients set billing_address = '1 rue du Test' where id in (:'client', '20000000-0000-0000-0000-000000000196');
select public.issue_invoice(('60000000-0000-0000-0000-00000000196' || n)::uuid) from generate_series(1, 6) n;

create function pg_temp.f(n integer) returns uuid language sql as
$$ select ('60000000-0000-0000-0000-00000000196' || n)::uuid $$;
create function pg_temp.part(n integer, amount numeric) returns jsonb language sql as
$$ select jsonb_build_object('invoice_id', pg_temp.f(n), 'amount', amount) $$;
create function pg_temp.encaisse(p_amount numeric, p_parts jsonb) returns uuid language sql as
$$ select public.record_client_receipt(current_setting('rts.test_client')::uuid, p_amount, 'bank_transfer', p_parts,
                                       public.paris_date(now()), ' VIR 196 ') $$;
create function pg_temp.reste(n integer) returns numeric language sql as
$$ select balance_due from public.v_invoice_balances where invoice_id = pg_temp.f(n) $$;

select is(pg_temp.reste(1), 20000::numeric, 'Facture de 20 000 € à régler');

-- ---------------------------------------------------------------------------
-- L'exemple du client, saisi par la réception
-- ---------------------------------------------------------------------------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(1, 20000), pg_temp.part(2, 10000))) as v1 \gset
select is((select count(*) from public.payments where receipt_id = :'v1'), 2::bigint, 'Un paiement par facture');
select is((select sum(amount_ttc) from public.payments where receipt_id = :'v1'), 30000::numeric, 'Le virement reste de 30 000 €');
select is((select string_agg(distinct note, '|') from public.payments where receipt_id = :'v1'), 'VIR 196', 'Référence reprise sur chaque part');
select is((select count(*) from public.payments where receipt_id = :'v1' and recorded_by = '00000000-0000-0000-0000-0000000000e1'),
          2::bigint, 'Personne qui a saisi gardée');
select is(pg_temp.reste(1), 0::numeric, 'Première facture soldée');
select is(pg_temp.reste(2), 10000::numeric, 'Deuxième facture payée à moitié');

select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(2, 10000), pg_temp.part(3, 20000))) as v2 \gset
select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(4, 20000), pg_temp.part(5, 10000))) as v3 \gset
select pg_temp.encaisse(10000, jsonb_build_array(pg_temp.part(5, 10000))) as v4 \gset
select is((select sum(pg_temp.reste(n)) from generate_series(1, 5) n), 0::numeric, 'Quatre virements : les cinq factures sont soldées');

-- ---------------------------------------------------------------------------
-- Annulation : le virement entier
-- ---------------------------------------------------------------------------
select id as part2 from public.payments where receipt_id = :'v1' and invoice_id = pg_temp.f(2) \gset
select throws_ok(format('select public.cancel_payment(%L)', :'part2'), '42501', null, 'La réception n''annule pas');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.cancel_payment(:'part2', 'Rejeté') as reversal \gset
select is((select reverses_payment_id from public.payments where id = :'reversal'), :'part2'::uuid, 'Renvoie l''annulation du paiement demandé');
select is(pg_temp.reste(1), 20000::numeric, 'Annuler une part rouvre aussi l''autre facture');
select is(pg_temp.reste(2), 10000::numeric, 'La deuxième facture garde son autre virement');
select is((select count(*) from public.payments where receipt_id = :'v1'), 4::bigint, 'Les parts d''origine restent, avec leurs annulations');
select is((select count(*) from public.payment_events where kind = 'cancelled' and reason = 'Rejeté'), 2::bigint,
          'Annulation inscrite à l''historique des deux factures');
select throws_ok(format('select public.cancel_payment(%L)', :'part2'), 'P0001', 'Ce paiement est déjà annulé', 'Pas de seconde annulation');
select is((select count(*) from public.payments where reverses_payment_id is not null), 2::bigint, 'Les autres virements ne bougent pas');

-- ---------------------------------------------------------------------------
-- Journal fiscal : lien entre les parts, intégrité
-- ---------------------------------------------------------------------------
select is((select count(*) from public.fiscal_journal where payload ->> 'reglement_id' = :'v1'), 4::bigint,
          'Le journal relie les parts et leurs annulations');
insert into public.payments (id, invoice_id, amount_ttc, method)
values ('70000000-0000-0000-0000-000000000196', pg_temp.f(6), 100, 'cash');
select is((select payload ? 'reglement_id' from public.fiscal_journal where document_id = '70000000-0000-0000-0000-000000000196'),
          false, 'Paiement simple : contenu journalisé inchangé');

-- ---------------------------------------------------------------------------
-- Refus : rien n'est enregistré
-- ---------------------------------------------------------------------------
select throws_ok($$ select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(1, 20000))) $$, 'P0001', null,
                 'Tout le montant reçu doit être réparti');
select throws_ok($$ select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(1, 30000))) $$, 'P0001', null,
                 'Pas plus que le reste dû d''une facture');
select throws_ok($$ select pg_temp.encaisse(20000, jsonb_build_array(pg_temp.part(1, 10000), pg_temp.part(1, 10000))) $$,
                 '22023', null, 'Une facture une seule fois');
select throws_ok($$ select pg_temp.encaisse(10000, jsonb_build_array(pg_temp.part(1, 15000), pg_temp.part(2, -5000))) $$,
                 '22023', null, 'Pas de montant négatif');
select throws_ok($$ select pg_temp.encaisse(30000, jsonb_build_array(pg_temp.part(1, 20000), pg_temp.part(6, 10000))) $$,
                 'P0001', 'Ces factures ne sont pas toutes à ce client', 'Pas la facture d''un autre client');
select throws_ok($$ select pg_temp.encaisse(10, '[]') $$, '22023', null, 'Au moins une facture');
select is(pg_temp.reste(1), 20000::numeric, 'Un refus n''enregistre rien');
select throws_ok($$ insert into public.payments (invoice_id, amount_ttc, method, receipt_id)
                    values (pg_temp.f(1), 10, 'cash', gen_random_uuid()) $$, '42501', null, 'Pas de lien posé à la main');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');
select throws_ok($$ select pg_temp.encaisse(10, jsonb_build_array(pg_temp.part(1, 10))) $$, '42501', null,
                 'Le comptable consulte, il n''enregistre pas');

select * from finish();
rollback;
