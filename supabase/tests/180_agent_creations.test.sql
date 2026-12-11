-- =============================================================================
-- Agent Direction : client, OR et devis préparés, créés seulement après validation
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(29);

\ir helpers/fixtures.psql

update public.clients set discount_percent = 10, hourly_rate = 82 where id = '20000000-0000-0000-0000-000000000001';
insert into public.service_packages (id, name, category, standard_hours, price, details) values
  ('80000000-0000-0000-0000-000000001801', 'Forfait test 180', 'pl', 1.5, 250, 'Huile comprise');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
insert into public.agent_actions (id, kind, payload, summary) values
  ('a1800000-0000-0000-0000-000000000001', 'new_client',
   '{"client_name": "Essai Frigo 180", "client_kind": "pro", "email": "contact@essai180.fr", "phone": "0102030405"}', 'Nouveau client'),
  ('a1800000-0000-0000-0000-000000000002', 'new_client',
   '{"client_name": "essai-frigo 180", "client_kind": "pro"}', 'Nouveau client en double'),
  ('a1800000-0000-0000-0000-000000000003', 'new_client',
   '{"client_name": "Jean Essai", "client_kind": "individual", "civility": "M.", "first_name": "Jean", "last_name": "Essai"}', 'Particulier'),
  ('a1800000-0000-0000-0000-000000000004', 'new_client',
   '{"client_name": "Siret Faux 180", "siret": "12345678900001"}', 'SIRET faux'),
  ('a1800000-0000-0000-0000-000000000005', 'new_order',
   '{"client_name": "Essai Frigo 180", "plate": "ZZ-180-ZZ", "vehicle_type": "vul", "requested_work": "Vidange\nPlaquettes avant", "mileage": 120000}', 'Nouvel OR'),
  ('a1800000-0000-0000-0000-000000000006', 'new_order',
   '{"client_name": "Logistique Martin", "plate": "AB-123-CD", "vehicle_type": "pl", "requested_work": "Vidange"}', 'OR au mauvais client'),
  ('a1800000-0000-0000-0000-000000000007', 'new_order',
   '{"client_name": "Inconnu 180", "plate": "YY-180-YY", "vehicle_type": "pl", "requested_work": "Vidange"}', 'OR sans client'),
  ('a1800000-0000-0000-0000-000000000008', 'new_quote',
   '{"client_name": "Transports Dupont", "plate": "AB-123-CD", "lines": [
      {"type": "labor", "description": "Remplacement embrayage", "quantity": 6},
      {"type": "part", "description": "Kit embrayage", "quantity": 1, "unit_price": 800},
      {"type": "part", "description": "Butée", "quantity": 2, "unit_price": null},
      {"type": "package", "package_id": "80000000-0000-0000-0000-000000001801", "quantity": 1}]}', 'Devis'),
  ('a1800000-0000-0000-0000-000000000009', 'new_quote',
   '{"client_name": "Transports Dupont", "lines": [{"type": "package", "package_id": "80000000-0000-0000-0000-0000000018ff", "quantity": 1}]}', 'Devis forfait inconnu'),
  ('a1800000-0000-0000-0000-000000000010', 'new_client', '{"client_name": "Réception Refusée 180"}', 'Autre');

select ok(not exists (select 1 from public.clients where name = 'Essai Frigo 180'), 'préparé : rien de créé');

-- Client
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000001')).status, 'done', 'client validé');
select is((select email || ' ' || phone || ' ' || kind::text from public.clients where name = 'Essai Frigo 180'),
          'contact@essai180.fr 0102030405 pro', 'client créé avec ses coordonnées');
select ok((select result ->> 'link' like '/clients/%' from public.agent_actions where id = 'a1800000-0000-0000-0000-000000000001'), 'lien vers la fiche');
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000002')).error, 'Le client « essai-frigo 180 » existe déjà', 'pas de doublon');
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000003')).status, 'done', 'particulier validé');
select is((select kind::text || ' ' || last_name from public.clients where name = 'Jean Essai'), 'individual Essai', 'particulier : prénom et nom');
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000004')).error, 'SIRET invalide', 'SIRET vérifié');

-- OR
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000005')).status, 'done', 'OR validé');
create temp table ordre as
  select r.* from public.repair_orders r join public.vehicles v on v.id = r.vehicle_id where v.plate = 'ZZ-180-ZZ';
select is((select count(*)::int from ordre), 1, 'un OR, sur le nouveau véhicule');
select is((select c.name from ordre o join public.clients c on c.id = o.client_id), 'Essai Frigo 180', 'OR au bon client');
select is((select vehicle_type::text || ' ' || mileage from ordre), 'vul 120000', 'type et kilométrage');
select is((select count(*)::int from public.ro_lines where repair_order_id = (select id from ordre)), 2, 'un travail par ligne');
select is((select summary from public.agent_actions where id = 'a1800000-0000-0000-0000-000000000005'),
          'Nouvel OR : ' || (select number from ordre), 'numéro ajouté au résumé');
select ok(exists (select 1 from public.ro_events where repair_order_id = (select id from ordre) and label like '%Agent Direction%'), 'noté dans l''historique');
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000006')).error, 'Le véhicule AB-123-CD est à un autre client', 'véhicule d''un autre client : refusé');
select matches((public.execute_agent_action('a1800000-0000-0000-0000-000000000007')).error, 'valide d''abord sa création', 'client inconnu : refusé');
select ok(not exists (select 1 from public.clients where name = 'Inconnu 180')
          and not exists (select 1 from public.vehicles where plate = 'YY-180-YY'), 'refus : ni client ni véhicule créé');

-- Devis
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000008')).status, 'done', 'devis validé');
create temp table devis as
  select q.* from public.quotes q join public.agent_actions a on (a.result ->> 'quote_id')::uuid = q.id
   where a.id = 'a1800000-0000-0000-0000-000000000008';
select is((select status::text from devis), 'in_progress', 'devis en brouillon, jamais envoyé');
select ok((select sent_at is null and public_token is null from devis), 'aucun lien public');
select is((select unit_price || ' ' || quantity::float from public.quote_lines where quote_id = (select id from devis) and line_type = 'labor'),
          '82.00 6', 'main-d''œuvre au taux du client');
select is((select bool_and(discount_percent = 10) from public.quote_lines where quote_id = (select id from devis)), true, 'remise du client');
select is((select count(*)::int from public.quote_lines where quote_id = (select id from devis) and line_type = 'part' and unit_price is null), 1, 'pièce sans prix : laissée vide');
select is((select unit_price || ' ' || description from public.quote_lines where quote_id = (select id from devis) and line_type = 'package'),
          e'250.00 Forfait test 180\nHuile comprise', 'forfait au prix du catalogue');
select is((public.execute_agent_action('a1800000-0000-0000-0000-000000000009')).error, 'Forfait introuvable', 'forfait inconnu : refusé');

-- Accès
select throws_ok($$select public.agent_create_record('new_client', '{"client_name": "Direct"}')$$, '42501', null, 'création directe refusée, même à la direction');
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select throws_ok($$select public.execute_agent_action('a1800000-0000-0000-0000-000000000010')$$, '42501', null, 'réception : refusée');
reset role;
select ok(not exists (select 1 from public.clients where name in ('Direct', 'Réception Refusée 180')), 'rien de créé sans la direction');

select * from finish();
rollback;
