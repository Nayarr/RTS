-- =============================================================================
-- Location : périodes, kilomètres et retour prévu après prolongation ou reconduction
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(21);

\ir helpers/fixtures.psql

insert into public.fleet_vehicles (id, plate, brand, model, category, daily_rate, mileage, license_category)
select ('60000000-0000-0000-0000-0000000021' || lpad(n::text, 2, '0'))::uuid, 'PR-2' || lpad(n::text, 2, '0') || '-LO',
       'Renault', 'Master', (case n when 7 then 'trailer' else 'van' end)::public.fleet_category, 95,
       case n when 7 then null else 1000 end, case n when 7 then 'BE' else 'B' end
from generate_series(1, 7) n;

-- Contrat déjà parti (clés remises, périodes du départ facturées)
create function pg_temp.partie(p_n integer, p_dep timestamptz, p_back timestamptz, p_period text, p_price numeric,
                               p_periods numeric, p_km integer) returns uuid language plpgsql as $$
declare v_id uuid := ('a0000000-0000-0000-0000-0000000021' || lpad(p_n::text, 2, '0'))::uuid;
begin
  insert into public.rentals (id, client_id, fleet_vehicle_id, departure_at, planned_return_at, unit_price, periods,
                              rate_period, km_included)
  values (v_id, '20000000-0000-0000-0000-000000000001',
          ('60000000-0000-0000-0000-0000000021' || lpad(p_n::text, 2, '0'))::uuid, p_dep, p_back, p_price, p_periods,
          p_period, p_km);
  perform set_config('rts.rental_transition', 'on', true);
  update public.rentals set status = 'active', departed_at = p_dep, departure_invoiced_periods = p_periods where id = v_id;
  perform set_config('rts.rental_transition', '', true);
  return v_id;
end $$;

-- ---------------------------------------------------------------- Prolongation à la main
select pg_temp.partie(1, '2026-10-05 09:00+02', '2026-10-07 18:00+02', 'day', 95, 2, 400) as jour \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
update public.rentals set planned_return_at = '2026-10-10 18:00+02' where id = :'jour';
select results_eq(format('select periods, km_included, departure_invoiced_periods from public.rentals where id = %L', :'jour'),
  $$ values (5.00::numeric, 1000, 2) $$, 'Trois jours de plus : périodes et km inclus suivent');
update public.rentals set planned_return_at = '2026-10-07 18:30+02' where id = :'jour';
select results_eq(format('select periods, km_included from public.rentals where id = %L', :'jour'),
  $$ values (2.00::numeric, 400) $$, 'Prolongation annulée : retour aux périodes du départ');
reset role;
select pg_temp.partie(2, '2026-09-01 09:00+02', '2026-10-01 18:00+02', 'month', 1500, 1, 3000) as mois \gset
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
update public.rentals set planned_return_at = '2026-10-02 18:00+02' where id = :'mois';
update public.rentals set planned_return_at = '2026-10-10 18:00+02' where id = :'mois';
select is((select periods from public.rentals where id = :'mois'), 2.00,
          'Deux prolongations dans le même mois : un seul mois de plus');
reset role;

-- ---------------------------------------------------------------- Tacite reconduction
select is(public.renew_overdue_rentals('2026-10-07 19:20+02'), 0, 'Moins d''une heure de retard : pas de reconduction');
select is(public.renew_overdue_rentals('2026-10-07 19:31+02'), 1, 'Plus d''une heure de retard : un jour de plus');
select results_eq(format('select periods, km_included, planned_return_at from public.rentals where id = %L', :'jour'),
  $$ values (3.00::numeric, 600, '2026-10-08 18:00+02'::timestamptz) $$, 'Km inclus augmentés d''un jour');
select is((select periods from public.rentals where id = :'mois'), 2.00, 'Contrat au mois pas encore à échéance');
select public.renew_overdue_rentals('2026-10-10 20:00+02');
select results_eq(format('select periods, planned_return_at from public.rentals where id = %L', :'mois'),
  $$ values (2.00::numeric, '2026-11-01 18:00+01'::timestamptz) $$,
  'Mois déjà compté par la prolongation : seule la fin est repoussée, à 18 h malgré l''heure d''hiver');

select pg_temp.partie(3, '2026-12-31 09:00+01', '2027-01-31 18:00+01', 'month', 1500, 1, 3000) as fin \gset
select public.renew_overdue_rentals('2027-02-01 09:00+01');
select is((select planned_return_at from public.rentals where id = :'fin'), '2027-02-28 18:00+01'::timestamptz,
          'Reconduit jusqu''à la fin de février');
select public.renew_overdue_rentals('2027-03-01 09:00+01');
select results_eq(format('select planned_return_at, periods, km_included, renewals from public.rentals where id = %L', :'fin'),
  $$ values ('2027-03-31 18:00+02'::timestamptz, 3.00::numeric, 9000, 2) $$, 'Puis au 31 mars, sans dérive');

select pg_temp.partie(4, '2026-10-02 17:00+02', '2026-10-05 08:00+02', 'weekend', 180, 1, null) as we \gset
select public.renew_overdue_rentals('2026-10-05 10:00+02');
select results_eq(format('select periods, planned_return_at from public.rentals where id = %L', :'we'),
  $$ values (1.50::numeric, '2026-10-06 08:00+02'::timestamptz) $$, 'Week-end prolongé d''un jour : un demi week-end');

-- Véhicule réservé ensuite : pas de reconduction, le bureau est prévenu
select pg_temp.partie(5, '2026-10-05 09:00+02', '2026-10-07 18:00+02', 'day', 95, 2, null) as bloque \gset
insert into public.rentals (client_id, fleet_vehicle_id, departure_at, planned_return_at)
values ('20000000-0000-0000-0000-000000000001', '60000000-0000-0000-0000-000000002105', '2026-10-08 08:00+02',
        '2026-10-09 18:00+02');
select public.renew_overdue_rentals('2026-10-07 20:00+02');
select results_eq(format('select periods, planned_return_at from public.rentals where id = %L', :'bloque'),
  $$ values (2.00::numeric, '2026-10-07 18:00+02'::timestamptz) $$, 'Réservé ensuite : contrat inchangé');
select is((select count(*)::int from public.notifications
           where dedupe_key like 'rental_renewal_blocked:' || :'bloque' || '%'), 2, 'Réservé ensuite : bureau prévenu');

-- ---------------------------------------------------------------- Clés et retour (prêts : états des lieux facultatifs)
insert into public.rentals (id, kind, client_id, fleet_vehicle_id, departure_at, planned_return_at, billable,
                            unit_price, periods, discount_percent) values
  ('a0000000-0000-0000-0000-000000002161', 'loan', '20000000-0000-0000-0000-000000000001',
   '60000000-0000-0000-0000-000000002106', now() - interval '3 days', now() - interval '1 day', true, 99.99, 30, 10),
  ('a0000000-0000-0000-0000-000000002162', 'loan', '20000000-0000-0000-0000-000000000002',
   '60000000-0000-0000-0000-000000002106', now(), now() + interval '1 day', false, 0, 1, 0);
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.start_rental('a0000000-0000-0000-0000-000000002161');
select is((select l.net_ht from public.rentals r join public.invoice_lines l on l.invoice_id = r.departure_invoice_id
           where r.id = 'a0000000-0000-0000-0000-000000002161'), 2699.73, 'Facture du départ : total du contrat au centime');
select throws_like($$ select public.start_rental('a0000000-0000-0000-0000-000000002162') $$,
  '%Véhicule pas encore rendu (contrat PR-%', 'Véhicule encore sorti : clés refusées');
select throws_ok($$ select public.return_rental('a0000000-0000-0000-0000-000000002161', now() - interval '2 hours') $$,
  '22023', 'Date de retour impossible', 'Retour avant le départ refusé');
select lives_ok($$ select public.return_rental('a0000000-0000-0000-0000-000000002161', now()) $$, 'Retour enregistré');
select lives_ok($$ select public.start_rental('a0000000-0000-0000-0000-000000002162') $$, 'Véhicule revenu : clés remises');
select public.close_rental('a0000000-0000-0000-0000-000000002161',
  '[{"description": "Prolongation", "quantity": 1, "unit_price": 99.99, "discount_percent": 10}]');
select is((select l.net_ht from public.invoice_lines l where l.description = 'Prolongation'), 89.99,
          'Prolongation : remise du contrat reprise');
reset role;

-- Rendu à l'heure mais saisi trois jours plus tard : les reconductions posées entre-temps sont retirées
select pg_temp.partie(7, date_trunc('minute', now()) - interval '6 days', date_trunc('minute', now()) - interval '3 days',
                      'day', 95, 3, 600) as tard \gset
select public.renew_overdue_rentals();
select cmp_ok((select periods from public.rentals where id = :'tard'), '>=', 6::numeric, 'Non rendu : reconduit chaque jour');
insert into public.rental_photos (rental_id, phase, slot, file_id)
select :'tard', 'return', s::public.rental_photo_slot, pg_temp.fake_file('ro_photo')
from unnest(array['front', 'back', 'left', 'right']) s;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.return_rental(:'tard', date_trunc('minute', now()) - interval '3 days' - interval '15 minutes');
select results_eq(
  format('select periods, km_included, renewals, planned_return_at from public.rentals where id = %L', :'tard'),
  $$ values (3.00::numeric, 600, 0, date_trunc('minute', now()) - interval '3 days') $$,
  'Heure réelle de retour : seules les périodes convenues restent');

select * from finish();
rollback;
