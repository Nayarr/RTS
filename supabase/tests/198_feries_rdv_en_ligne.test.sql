-- =============================================================================
-- Prise de rendez-vous en ligne : aucun créneau les jours fériés
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(6);

\ir helpers/fixtures.psql

select is((select count(*)::integer from public.booking_free_slots('2026-12-25', 1)), 0,
  'Noël : aucun créneau');
select is((select count(*)::integer from public.booking_free_slots('2027-01-01', 1)), 0,
  'Jour de l''an : aucun créneau');
select is((select count(*)::integer
           from unnest(array['2027-03-29', '2027-05-06', '2027-05-17']::date[]) as day
           cross join lateral public.booking_free_slots(day, 1)), 0,
  'Lundi de Pâques, Ascension et lundi de Pentecôte : aucun créneau');
select ok((select count(*) from public.booking_free_slots('2026-12-24', 1)) > 0,
  'La veille de Noël reste ouverte');
select ok((select count(*) from public.booking_free_slots('2027-03-30', 1)) > 0,
  'Le lendemain du lundi de Pâques reste ouvert');
-- Trois semaines à cheval sur les fêtes, comme sur la page du client : 15 jours ouvrés, 2 fériés
select is((select count(distinct slot_date)::integer from public.booking_free_slots('2026-12-21', 21)), 13,
  'Sur trois semaines, seuls les deux jours fériés sont retirés');

select * from finish();
rollback;
