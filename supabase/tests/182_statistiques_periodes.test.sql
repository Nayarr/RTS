-- =============================================================================
-- Statistiques par période : jours, mois, bornes de Paris, avoirs, factures hors statistiques
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(9);

\ir helpers/fixtures.psql

set local session_replication_role = replica;
-- Mars 2019 : aucune autre facture dans la base
update public.company_settings set go_live_on = null;
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc, stats_excluded) values
  ('80000000-0000-0000-0000-00000000000a', 'F90001', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont', '2019-03-04 10:00+01', '2019-04-04', 300, 60, 360, false),
  -- 23 h 30 à Paris le 4 : encore le 4 (le 4 à 22 h 30 UTC)
  ('80000000-0000-0000-0000-00000000000b', 'F90002', 'issued', '20000000-0000-0000-0000-000000000001', 'Transports Dupont', '2019-03-04 22:30+00', '2019-04-04', 100, 20, 120, false),
  -- 0 h 30 à Paris le 6, soit le 5 à 23 h 30 UTC
  ('80000000-0000-0000-0000-00000000000c', 'F90003', 'issued', '20000000-0000-0000-0000-000000000002', 'Logistique Martin', '2019-03-05 23:30+00', '2019-04-04', 50, 10, 60, false),
  ('80000000-0000-0000-0000-00000000000d', 'F90004', 'issued', '20000000-0000-0000-0000-000000000002', 'Logistique Martin', '2019-03-04 11:00+01', '2019-04-04', 999, 0, 999, true);
insert into public.invoice_lines (invoice_id, line_type, description, unit_price, quantity, purchase_price) values
  ('80000000-0000-0000-0000-00000000000a', 'labor', 'MO', 200, 1, null),
  ('80000000-0000-0000-0000-00000000000a', 'part', 'Filtre', 50, 2, 30),
  ('80000000-0000-0000-0000-00000000000b', 'labor', 'MO', 100, 1, null),
  ('80000000-0000-0000-0000-00000000000c', 'labor', 'MO', 50, 1, null),
  ('80000000-0000-0000-0000-00000000000d', 'labor', 'MO', 999, 1, null);
insert into public.credit_notes (number, invoice_id, amount_ht, issued_at) values
  ('AV90001', '80000000-0000-0000-0000-00000000000a', 40, '2019-03-05 10:00+01'),
  ('AV90002', '80000000-0000-0000-0000-00000000000d', 999, '2019-03-05 10:00+01');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

select results_eq(
  $$ select bucket, invoice_count, labor_ht, parts_ht, parts_margin_ht, credit_notes_ht, total_ht
     from public.period_statistics('2019-03-04', '2019-03-07', 'day') $$,
  $$ values ('2019-03-04'::date, 2::bigint, 300::numeric, 100::numeric, 40::numeric, 0::numeric, 400::numeric),
            ('2019-03-05'::date, 0::bigint, 0::numeric, 0::numeric, 0::numeric, 40::numeric, -40::numeric),
            ('2019-03-06'::date, 1::bigint, 50::numeric, 0::numeric, 0::numeric, 0::numeric, 50::numeric) $$,
  'Par jour de Paris : avoir déduit à sa date, jour sans facture présent, facture hors statistiques ignorée');
select is((select count(*) from public.period_statistics('2019-01-01', '2020-01-01', 'month')), 12::bigint, 'Année : douze mois');
select is((select total_ht from public.period_statistics('2019-01-01', '2020-01-01', 'month') where bucket = '2019-03-01'),
          410::numeric, 'Même total par mois que la somme des jours');
select is((select sum(total_ht) from public.period_statistics('2019-03-01', '2019-03-06', 'day')), 360::numeric,
          'Fin exclue : la facture du 6 ne compte pas');
select is((select sum(amount_ht) from public.period_labor_revenue('2019-03-04', '2019-03-05')), 300::numeric,
          'Main d''œuvre du jour, toutes catégories');
select results_eq(
  $$ select number, is_credit_note, total_ht from public.period_documents('2019-03-04', '2019-03-06') $$,
  $$ values ('AV90001'::text, true, -40::numeric), ('F90002', false, 100::numeric), ('F90001', false, 300::numeric) $$,
  'Factures et avoirs, du plus récent au plus ancien');
select throws_ok($$ select * from public.period_statistics('2019-03-04', '2019-03-04', 'day') $$, '22023', null, 'Période vide refusée');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ select * from public.period_statistics('2019-03-04', '2019-03-05') $$, '42501', null, 'La réception ne voit pas les statistiques');
select throws_ok($$ select * from public.period_documents('2019-03-04', '2019-03-05') $$, '42501', null, 'Ni le détail des factures');

select * from finish();
rollback;
