-- =============================================================================
-- Types de revenu : parking, location et vente de véhicule à part, total HT inchangé
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(30);

\ir helpers/fixtures.psql

-- ---------------------------------------------------------------- Classement
create function pg_temp.kind(p_type public.line_type, p_text text, p_ro boolean default false, p_rental boolean default false,
                             p_parking boolean default false) returns text language sql as $$
  select public.invoice_line_revenue_type(p_type, p_text, case when p_ro then gen_random_uuid() end,
           case when p_rental then gen_random_uuid() end, case when p_parking then gen_random_uuid() end);
$$;
select is(pg_temp.kind('labor', 'Vidange', true), 'workshop', 'Main d''œuvre d''un OR : atelier');
select is(pg_temp.kind('package', 'Contrat d''entretien · mars'), 'workshop', 'Contrat d''entretien : atelier');
select is(pg_temp.kind('package', 'Location de places de parking · Fond', false, false, true), 'parking', 'Contrat de parking');
select is(pg_temp.kind('labor', 'Badge perdu', false, false, true), 'parking', 'Contrat de parking : frais compris');
select is(pg_temp.kind('package', 'Location de place de parking · contrat PK00001'), 'parking', 'Copie d''une facture de parking, sans lien');
select is(pg_temp.kind('labor', 'frais de stationnement : 3 jours', true), 'parking', 'Frais de stationnement ajoutés sur la facture d''un OR');
select is(pg_temp.kind('package', 'Frein de stationnement', true), 'workshop', 'Frein de stationnement : atelier');
select is(pg_temp.kind('part', 'Stationnement (panneau)', true), 'workshop', 'Une pièce reste une pièce');
select is(pg_temp.kind('rental', 'Location Renault'), 'rental', 'Ligne de location');
select is(pg_temp.kind('package', 'Nettoyage', false, true), 'rental', 'Frais sur une facture de location');
select is(pg_temp.kind('labor', 'Réparation', true, true), 'workshop', 'Travaux d''un OR ajoutés à une location : atelier');
select is(pg_temp.kind('vehicle', 'Vente véhicule'), 'vehicle_sale', 'Vente de véhicule');

-- ---------------------------------------------------------------- Factures de chaque type, mars 2019
reset role;
set local session_replication_role = replica;
update public.company_settings set go_live_on = null;
insert into public.repair_orders (id, number, client_id, vehicle_id, vehicle_type, status, technician_id)
values ('50000000-0000-0000-0000-000000000231', 'OR-T-231', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'invoiced', '10000000-0000-0000-0000-0000000000a1');
insert into public.invoices (id, number, status, client_id, client_name, issued_at, due_date, total_ht, total_vat, total_ttc, rental_id,
                             parking_contract_id, parking_period_start, vat_scheme, margin_purchase_price, margin_vat_rate, stats_excluded)
select ('80000000-0000-0000-0000-00000000231' || n)::uuid, 'F9231' || n, 'issued', '20000000-0000-0000-0000-000000000001',
       'Transports Dupont', day::timestamp + interval '10 hours', day + 30, ht, vat, ht + vat, rental::uuid, parking::uuid, case when parking is not null then day end, scheme,
       case when scheme = 'margin' then 9000 end, case when scheme = 'margin' then 20 end, excluded
from (values
  -- Atelier : main d'œuvre 200, pièces 100 (achat 60)
  (1, date '2019-03-04', 300, 60, null, null, 'normal', false),
  -- Contrat de parking, un mois
  (2, date '2019-03-04', 350, 70, null, '90000000-0000-0000-0000-000000000231', 'normal', false),
  -- Location : 500, plus 40 de nettoyage saisi en forfait et une heure de main d'œuvre à 60
  (3, date '2019-03-05', 600, 120, '90000000-0000-0000-0000-000000000232', null, 'normal', false),
  -- Vente à la TVA sur la marge : 12 000 TTC, dont 500 de TVA
  (4, date '2019-03-05', 11500, 500, null, null, 'margin', false),
  -- Facture mixte d'un OR : main d'œuvre 100, pièce 50, stationnement 90, vente d'une remorque 1 000
  (5, date '2019-03-06', 1240, 248, null, null, 'normal', false),
  -- Parking hors statistiques
  (6, date '2019-03-06', 777, 0, null, '90000000-0000-0000-0000-000000000231', 'normal', true)
) as f(n, day, ht, vat, rental, parking, scheme, excluded);
insert into public.invoice_lines (invoice_id, repair_order_id, line_type, description, unit_price, quantity, purchase_price, billed_hours)
select ('80000000-0000-0000-0000-00000000231' || n)::uuid,
       case when n = 5 then '50000000-0000-0000-0000-000000000231'::uuid end,
       kind::public.line_type, text, price, qty, cost, hours
from (values
  (1, 'labor', 'Vidange', 100, 2, null, 2),
  (1, 'part', 'Filtre', 50, 2, 30, null),
  (2, 'package', 'Location de places de parking', 175, 2, null, null),
  (3, 'rental', 'Location Renault', 100, 5, null, null),
  (3, 'package', 'Nettoyage', 40, 1, null, null),
  (3, 'labor', 'Remise en état', 60, 1, null, 1),
  (4, 'vehicle', 'Vente véhicule d''occasion', 12000, 1, null, null),
  (5, 'labor', 'Freins', 100, 1, null, 1),
  (5, 'part', 'Plaquettes', 50, 1, 20, null),
  (5, 'package', 'Frais de stationnement · 3 jours', 30, 3, null, 3),
  (5, 'vehicle', 'Remorque', 1000, 1, null, null),
  (5, 'text', 'Merci', null, 1, null, null),
  (6, 'package', 'Location de places de parking', 777, 1, null, null)
) as l(n, kind, text, price, qty, cost, hours);
insert into public.credit_notes (number, invoice_id, amount_ht, vat_rate, issued_at) values
  ('AV92311', '80000000-0000-0000-0000-000000002312', 35, 20, '2019-03-06 10:00'),
  ('AV92312', '80000000-0000-0000-0000-000000002315', 124, 20, '2019-03-07 10:00');
set local session_replication_role = origin;

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction

select results_eq(
  $$ select bucket, invoice_count, labor_ht, parts_ht, parts_margin_ht, parking_ht, rental_ht, vehicle_sale_ht, credit_notes_ht, total_ht
     from public.period_statistics('2019-03-04', '2019-03-08', 'day') $$,
  $$ values ('2019-03-04'::date, 2::bigint, 200::numeric, 100::numeric, 40::numeric, 350::numeric, 0::numeric, 0::numeric, 0::numeric, 650::numeric),
            ('2019-03-05', 2, 0, 0, 0, 0, 600, 11500, 0, 12100),
            ('2019-03-06', 1, 100, 50, 30, 90, 0, 1000, 35, 1205),
            ('2019-03-07', 0, 0, 0, 0, 0, 0, 0, 124, -124) $$,
  'Par jour : chaque ligne dans un seul type, avoir déduit du total à sa date');
select results_eq(
  $$ select workshop_count, parking_count, rental_count, vehicle_sale_count
     from public.period_statistics('2019-03-01', '2019-04-01', 'month') $$,
  $$ values (2::bigint, 2::bigint, 1::bigint, 2::bigint) $$,
  'Factures comptées par type : une facture qui en mêle plusieurs compte dans chacun');
select is((select sum(labor_ht + parts_ht + parking_ht + rental_ht + vehicle_sale_ht - credit_notes_ht)
           from public.period_statistics('2019-03-01', '2019-04-01', 'month')),
          (select sum(total_ht) from public.period_statistics('2019-03-01', '2019-04-01', 'month')),
          'Les types s''additionnent au total');
select is((select sum(total_ht) from public.period_statistics('2019-03-01', '2019-04-01', 'month')),
          (select sum(total_ht) from public.invoices where number like 'F9231%' and not stats_excluded)
          - (select sum(amount_ht) from public.credit_notes where number like 'AV9231%'),
          'Le total est celui des factures émises, moins les avoirs');
select is((select count(*) from public.v_invoice_line_economics
           where net_ht <> labor_ht + parts_ht + parking_ht + rental_ht + vehicle_sale_ht), 0::bigint,
          'Aucune ligne comptée deux fois ni oubliée, dans toute la base');
select is((select count(*) from public.v_invoice_line_economics where invoice_number = 'F92316'), 0::bigint,
          'Facture hors statistiques : toujours exclue');
select results_eq(
  $$ select number, labor_ht, parts_ht, parking_ht, rental_ht, vehicle_sale_ht, total_ht
     from public.period_documents('2019-03-06', '2019-03-08') $$,
  $$ values ('AV92312'::text, 0::numeric, 0::numeric, 0::numeric, 0::numeric, 0::numeric, -124::numeric),
            ('F92315', 100, 50, 90, 0, 1000, 1240),
            ('AV92311', 0, 0, 0, 0, 0, -35) $$,
  'Factures et avoirs : facture mixte répartie');
select is((select sum(amount_ht) from public.period_labor_revenue('2019-03-01', '2019-04-01')), 300::numeric,
          'Main d''œuvre par taux : sans celle d''une facture de location');
select results_eq(
  $$ select f ->> 'labor_ht', f ->> 'parts_ht', f ->> 'parking_ht', f ->> 'rental_ht', f ->> 'vehicle_sale_ht', f ->> 'revenue_ht'
     from (select public.monthly_report('2019-03-01') -> 'figures' as f) r $$,
  $$ values ('300.00', '150.00', '440.00', '600.00', '12500.00', '13831.00') $$,
  'Rapport mensuel : mêmes montants');
select results_eq(
  $$ select parking_ht, rental_ht, vehicle_sale_ht, total_ht from public.v_monthly_revenue where month = '2019-03-01' $$,
  $$ values (440::numeric, 600::numeric, 12500::numeric, 13990::numeric) $$, 'CA par mois : mêmes montants, avant avoirs');

-- Avoir de 10 % sur la facture mixte : chaque type au prorata
select results_eq(
  $$ select labor_ht, parts_ht, parts_margin_ht, parking_ht, rental_ht, vehicle_sale_ht, billed_hours
     from public.profitability_report('2019-03-01', '2019-04-01') where vehicle_id = '30000000-0000-0000-0000-000000000001' $$,
  $$ values (90::numeric, 45::numeric, 25::numeric, 81::numeric, 0::numeric, 900::numeric, 1::numeric) $$,
  'Rentabilité : avoir au prorata de chaque type, heures de l''atelier seulement');
select results_eq(
  $$ select labor_ht, sales_margin_ht, billed_hours from public.technician_performance('2019-03-01', '2019-04-01')
     where technician_id = '10000000-0000-0000-0000-0000000000a1' $$,
  $$ values (90::numeric, 25::numeric, 1::numeric) $$,
  'Technicien : ni stationnement ni vente en main d''œuvre, marge de vente inchangée');

-- ---------------------------------------------------------------- Vrais modules, sans rien saisir de plus
reset role;
update public.company_settings set parking_rate_pl = 30, supplies_fee_ht = 0;
insert into public.fleet_vehicles (id, plate, brand, model, category, daily_rate)
values ('f0000000-0000-0000-0000-000000000231', 'VE-231-AA', 'Renault', 'T', 'tractor', 100);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
create temp table made (kind text, invoice_id uuid);
insert into made select 'parking_or', public.build_parking_invoice_draft('50000000-0000-0000-0000-000000000231',
  public.paris_date(now()) - 3, public.paris_date(now()));
insert into made select 'copie', public.duplicate_invoice((select invoice_id from made));
insert into made select 'vente', public.sell_fleet_vehicle('f0000000-0000-0000-0000-000000000231',
  '20000000-0000-0000-0000-000000000001', now(), 1000, 'margin', 12000, 9000);
select public.create_parking_contract('20000000-0000-0000-0000-000000000001', public.paris_date(now()), null,
  '19 rue du Test, 95190 Goussainville', null, 0, '[{"quantity": 2, "unit_price": 100}]',
  '[{"title": "Objet", "paragraphs": ["Location de places."]}]') as pk \gset
insert into made select 'contrat', id from public.invoices where parking_contract_id = :'pk';
select sum(total_ht) as avant from public.period_statistics(public.paris_date(now()), public.paris_date(now()) + 1) \gset
select public.issue_invoice(invoice_id) from made;
select results_eq(
  $$ select m.kind, e.revenue_type, sum(e.net_ht) from made m join public.v_invoice_line_economics e using (invoice_id)
     group by 1, 2 order by 1 $$,
  $$ values ('contrat'::text, 'parking'::text, 200::numeric), ('copie', 'parking', 90), ('parking_or', 'parking', 90),
            ('vente', 'vehicle_sale', 11500) $$,
  'Factures préparées par l''appli : classées toutes seules');
select is((select sum(total_ht) from public.period_statistics(public.paris_date(now()), public.paris_date(now()) + 1)) - :avant,
          11880::numeric, 'Total du jour : la somme des factures émises');

-- ---------------------------------------------------------------- Agent et droits
reset role;
select results_eq(
  $$ select activite, sum(ca_ht) from agent_lecture.chiffre_affaires where jour between '2019-03-01' and '2019-03-31' group by 1 order by 1 $$,
  $$ values ('atelier'::text, 450::numeric), ('avoir', -159), ('location', 600), ('parking', 440), ('vente_vehicule', 12500) $$,
  'Agent : CA par activité');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$ select * from public.period_statistics('2019-03-04', '2019-03-05') $$, '42501', null, 'La réception ne voit pas les statistiques');
select throws_ok($$ select * from public.profitability_report() $$, '42501', null, 'Ni la rentabilité');
select throws_ok($$ select * from public.monthly_statistics(3) $$, '42501', null, 'Ni l''évolution par mois');

select * from finish();
rollback;
