-- =============================================================================
-- Fiches clients : le comptable lit tout, ne crée ni ne modifie rien ; le bureau garde ses droits
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(22);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000001f1', 'comptable@test.fr'),
  ('00000000-0000-0000-0000-0000000001f2', 'compta.reception@test.fr');
insert into public.profiles (id, email, full_name, role) values
  ('00000000-0000-0000-0000-0000000001f1', 'comptable@test.fr', 'Comptable', 'accountant'),
  ('00000000-0000-0000-0000-0000000001f2', 'compta.reception@test.fr', 'Compta et réception', 'accountant');
update public.profiles set roles = array['accountant', 'reception']::public.app_role[]
where id = '00000000-0000-0000-0000-0000000001f2';

-- Une vidange, un renouvellement et un changement de propriétaire saisis par le bureau
insert into public.vehicle_oil_changes (vehicle_id, done_on, mileage)
values ('30000000-0000-0000-0000-000000000001', '2026-11-02', 120000);
insert into public.vehicle_owner_changes (vehicle_id, from_client_id, to_client_id)
values ('30000000-0000-0000-0000-000000000003', '20000000-0000-0000-0000-000000000001',
        '20000000-0000-0000-0000-000000000002');

select pg_temp.act_as('00000000-0000-0000-0000-0000000001f1');  -- comptable

-- Lecture : clients, véhicules et ce qui s'affiche sur leurs fiches
select ok((select count(*) from public.clients) >= 2, 'Le comptable lit les clients');
select ok((select count(*) from public.v_clients_overview) >= 2, 'Il lit la liste des clients');
select ok((select count(*) from public.v_vehicles_overview
           where client_id = '20000000-0000-0000-0000-000000000001') >= 2, 'Il lit les véhicules d''un client');
select is((select count(*) from public.vehicle_oil_changes
           where vehicle_id = '30000000-0000-0000-0000-000000000001'), 1::bigint,
          'Il lit les vidanges hors atelier');
select is((select count(*) from public.vehicle_owner_changes
           where vehicle_id = '30000000-0000-0000-0000-000000000003'), 1::bigint,
          'Il lit les anciens propriétaires');
select lives_ok($$ select count(*) from public.vehicle_deadline_renewals $$, 'Il lit les renouvellements');

-- Écriture : rien sur les clients
select throws_ok($$ insert into public.clients (name) values ('Client du comptable') $$,
                 '42501', null, 'Pas de création de client');
with u as (
  update public.clients set email = 'autre@test.fr'
  where id = '20000000-0000-0000-0000-000000000001' returning 1
)
select is(count(*), 0::bigint, 'Pas de modification de l''e-mail') from u;
with u as (
  update public.clients set other_emails = '[{"label": "Compta", "email": "c@test.fr", "billing_copy": true}]'
  where id = '20000000-0000-0000-0000-000000000001' returning 1
)
select is(count(*), 0::bigint, 'Pas d''autre e-mail ajouté') from u;
with u as (
  update public.clients set billing_address = '9 rue du Comptable', siret = null
  where id = '20000000-0000-0000-0000-000000000001' returning 1
)
select is(count(*), 0::bigint, 'Pas de modification des coordonnées de facturation') from u;
with d as (delete from public.clients where id = '20000000-0000-0000-0000-000000000002' returning 1)
select is(count(*), 0::bigint, 'Pas de suppression de client') from d;

-- Écriture : rien sur les véhicules ni sur ce qui s'y rattache
select throws_ok($$ insert into public.vehicles (plate, vehicle_type) values ('ZZ-999-ZZ', 'pl') $$,
                 '42501', null, 'Pas de création de véhicule');
with u as (
  update public.vehicles set mileage = 1 where id = '30000000-0000-0000-0000-000000000001' returning 1
)
select is(count(*), 0::bigint, 'Pas de modification de véhicule') from u;
select throws_ok(
  $$ insert into public.vehicle_oil_changes (vehicle_id, done_on) values ('30000000-0000-0000-0000-000000000001', '2026-12-01') $$,
  '42501', null, 'Pas de vidange ajoutée');
select throws_ok(
  $$ select public.transfer_vehicle('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000002') $$,
  '42501', null, 'Pas de transfert de véhicule');
select throws_ok($$ select public.share_client_portal('20000000-0000-0000-0000-000000000001') $$,
                 '42501', null, 'Pas de lien d''espace client');

-- Devis : client et véhicule déjà en base seulement
select lives_ok($$ select public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') $$,
                'Devis pour un client et un véhicule connus');
select throws_ok($$ select public.create_quote('Client inconnu du comptable') $$,
                 '42501', 'Client inconnu : sa fiche est créée par la réception ou la direction',
                 'Devis refusé pour un client inconnu');
select throws_ok($$ select public.create_quote('Transports Dupont', 'NE-000-UF', 'pl') $$,
                 '42501', 'Véhicule inconnu : sa fiche est créée par la réception ou la direction',
                 'Devis refusé pour un véhicule inconnu');

-- Compte comptable et réception : en vue réception, il garde les droits du bureau
select pg_temp.act_as('00000000-0000-0000-0000-0000000001f2');
select throws_ok($$ insert into public.clients (name) values ('Client vue comptable') $$,
                 '42501', null, 'Vue comptable : pas de création');
select public.set_active_role('reception');
select lives_ok($$ insert into public.clients (name) values ('Client vue réception') $$,
                'Vue réception : création permise');

-- La réception crée toujours un client depuis un devis
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select lives_ok($$ select public.create_quote('Nouveau client du bureau', 'NB-111-UR', 'vul') $$,
                'La réception crée client et véhicule depuis un devis');

select * from finish();
rollback;
