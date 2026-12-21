-- =============================================================================
-- Une saisie = un enregistrement (OR, rendez-vous, devis, contrat), OR enregistré avec sa note, son dépannage,
-- sa vidange déclarée et son SAV ; contrats d'entretien : OR direct compté, rendez-vous passé sans effet
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

\ir helpers/fixtures.psql

\set cle '''11111111-1111-1111-1111-111111111111'''
\set cle2 '''22222222-2222-2222-2222-222222222222'''

-- ---------------------------------------------------------------- OR
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select id as ro from public.create_repair_order(
  p_plate => 'AB-123-CD', p_vehicle_type => 'pl', p_client_name => 'Transports Dupont', p_requested_work => 'Freins',
  p_request_id => :cle, p_technician_note => ' Clés au bureau ',
  p_roadside => '{"address": "A1, aire de Vémars", "km": 40.5, "minutes": 50, "price_ht": 120}',
  p_oil_change_on => '2026-01-10', p_oil_change_mileage => 90000) \gset
select results_eq(
  format('select technician_note, intervention_type::text, roadside_address, roadside_km, roadside_minutes, roadside_price_ht
            from public.repair_orders where id = %L', :'ro'),
  $$ values ('Clés au bureau', 'roadside', 'A1, aire de Vémars', 40.5::numeric, 50, 120::numeric) $$,
  'Note et dépannage enregistrés avec l''OR');
select is((select count(*) from public.vehicle_oil_changes where done_on = '2026-01-10' and mileage = 90000), 1::bigint,
          'Vidange déclarée enregistrée avec l''OR');
select is((select id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins', p_request_id => :cle)),
          :'ro'::uuid, 'Même saisie renvoyée : le même OR');
select is((select count(*) from public.vehicle_oil_changes where done_on = '2026-01-10'), 1::bigint,
          'Rien n''est enregistré une seconde fois');
select isnt((select id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins', p_request_id => :cle2)),
            :'ro'::uuid, 'Autre saisie : un autre OR');
select isnt((select id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins')), null,
            'Sans identifiant de saisie : création comme avant');

-- SAV avec l'OR, ou rien du tout
select is((select sav_of_repair_order_id from public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Reprise',
             p_sav_origin_id => :'ro')), :'ro'::uuid, 'SAV rattaché dans la même transaction');
select count(*) as avant from public.repair_orders \gset
select throws_ok(format($$ select public.create_repair_order('EF-456-GH', 'pl', 'Transports Dupont', 'Reprise',
                           p_sav_origin_id => %L) $$, :'ro'), '22023', null, 'SAV impossible (autre véhicule) : refusé');
select is((select count(*) from public.repair_orders), :'avant'::bigint, 'Aucun OR créé à moitié');

-- ---------------------------------------------------------------- Rendez-vous, devis, contrat
select id as rdv from public.save_appointment('Transports Dupont', 'AB-123-CD', 'pl', current_date + 9, '10:00',
                                              p_request_id => :cle2) \gset
select is((select id from public.save_appointment('Transports Dupont', 'AB-123-CD', 'pl', current_date + 9, '10:00',
                                                  p_request_id => :cle2)), :'rdv'::uuid, 'Même rendez-vous renvoyé');
select id as devis from public.create_quote('Transports Dupont', p_request_id => '33333333-3333-3333-3333-333333333333') \gset
select is((select id from public.create_quote('Transports Dupont', p_request_id => '33333333-3333-3333-3333-333333333333')),
          :'devis'::uuid, 'Même devis renvoyé');
select id as contrat from public.save_maintenance_contract('Transports Dupont', 'Vidange', array['AB-123-CD'],
  p_frequency_months => 1, p_starts_on => current_date - 200, p_request_id => '44444444-4444-4444-4444-444444444444') \gset
select is((select id from public.save_maintenance_contract('Transports Dupont', 'Vidange', array['AB-123-CD'],
             p_frequency_months => 1, p_starts_on => current_date - 200,
             p_request_id => '44444444-4444-4444-4444-444444444444')), :'contrat'::uuid, 'Même contrat renvoyé');
select throws_ok($$ select * from public.creation_requests $$, '42501', null, 'Identifiants de saisie : pas lisibles');
select throws_ok($$ select public.claim_creation_request(gen_random_uuid(), 'quote') $$, '42501', null,
                 'Fonctions internes : pas appelables');
reset role;

-- ---------------------------------------------------------------- Contrat d'entretien
insert into public.appointments (vehicle_id, client_id, scheduled_date, start_time, maintenance_contract_id)
select id, client_id, current_date - 90, '10:00', :'contrat' from public.vehicles where plate = 'AB-123-CD';
select results_eq(
  format('select service_due, appointment_planned from public.v_contract_vehicle_status where contract_id = %L', :'contrat'),
  $$ values (true, false) $$, 'Rendez-vous passé sans venue : entretien à planifier');
update public.appointments set scheduled_date = current_date + 1 where maintenance_contract_id = :'contrat';
select is((select appointment_planned from public.v_contract_vehicle_status where contract_id = :'contrat'), true,
          'Rendez-vous à venir : entretien prévu');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok(format($$ select public.create_repair_order('EF-456-GH', 'pl', 'Transports Dupont', 'Entretien',
                           p_maintenance_contract_id => %L) $$, :'contrat'), '22023', null, 'Véhicule hors du contrat : refusé');
select public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Freins');
select is((select service_due from public.v_contract_vehicle_status where contract_id = :'contrat'), true,
          'OR sans rapport : l''entretien reste dû');
select public.create_repair_order('AB-123-CD', 'pl', 'Transports Dupont', 'Entretien', p_maintenance_contract_id => :'contrat');
select is((select service_due from public.v_contract_vehicle_status where contract_id = :'contrat'), false,
          'OR ouvert pour le contrat : entretien fait');

select * from finish();
rollback;
