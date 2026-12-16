-- =============================================================================
-- Pièces : mémoire des achats (références apprises, achats des OR, pièce d'une saisie du bureau)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(28);

\ir helpers/fixtures.psql

insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr');
insert into public.profiles (id, email, full_name, role)
values ('00000000-0000-0000-0000-0000000000f1', 'comptable@test.fr', 'Comptable', 'accountant');

insert into public.suppliers (id, name) values
  ('9b000000-0000-0000-0000-000000000189', 'Distri PL'),
  ('9b000000-0000-0000-0000-000000000190', 'Autodistribution');
insert into public.repair_orders (id, vehicle_id, requested_work, technician_id)
values ('50000000-0000-0000-0000-000000000189', '30000000-0000-0000-0000-000000000001', 'Vidange',
        '10000000-0000-0000-0000-0000000000a1');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

-- ---------------------------------------------------------------- Achat sur un OR : nouvelle pièce
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price,
                             supplier_id, brand, manufacturer_ref, oem_ref, created_at)
values ('51000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Filtre à huile', 2, 12.40, '9b000000-0000-0000-0000-000000000189', 'Mann', 'HU 711', '5010-477 842',
        '2026-12-03 10:00+01');
select isnt((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000001'), null,
            'Ligne de pièce avec références : rattachée à une pièce créée');
select part_id as filtre from public.ro_lines where id = '51000000-0000-0000-0000-000000000001' \gset
select is((select array_agg(kind || ':' || ref || ':' || coalesce(brand, '') order by kind)
           from public.part_references where part_id = :'filtre'),
          array['brand:HU 711:Mann', 'oem:5010-477 842:'], 'Références constructeur et de marque apprises');
select results_eq(
  $$ select supplier_id, purchased_on, unit_price, quantity, brand, manufacturer_ref
     from public.part_purchases where ro_line_id = '51000000-0000-0000-0000-000000000001' $$,
  $$ values ('9b000000-0000-0000-0000-000000000189'::uuid, date '2026-12-03', 12.40::numeric(12,2),
            2::numeric(10,2), 'Mann'::text, 'HU 711'::text) $$,
  'Achat : fournisseur, jour d''ajout de la ligne, prix unitaire, quantité, marque et référence');

-- ---------------------------------------------------------------- Même référence constructeur, autre marque
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price,
                             supplier_id, brand, manufacturer_ref, oem_ref)
values ('51000000-0000-0000-0000-000000000002', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Filtre huile moteur', 1, 11.90, '9b000000-0000-0000-0000-000000000190', 'Bosch', 'F 026 407 108',
        '5010477842');
select is((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000002'), :'filtre'::uuid,
          'Même référence constructeur (sans séparateurs), autre désignation : même pièce');
select is((select count(*) from public.part_references where part_id = :'filtre' and kind = 'brand'), 2::bigint,
          'La référence Bosch rejoint la pièce');
select is((select count(*) from public.parts where designation = 'Filtre huile moteur'), 0::bigint,
          'Aucun doublon créé');

-- ---------------------------------------------------------------- Référence de marque seule
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price, brand,
                             manufacturer_ref)
values ('51000000-0000-0000-0000-000000000003', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Filtre', 1, 12.60, 'BOSCH', 'f026-407.108');
select is((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000003'), :'filtre'::uuid,
          'Référence de marque connue (casse et séparateurs ignorés) : même pièce');
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price,
                             manufacturer_ref)
values ('51000000-0000-0000-0000-000000000004', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Filtre', 1, 12.10, 'HU711');
select is((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000004'), :'filtre'::uuid,
          'Référence sans marque, connue d''une seule pièce : même pièce');
select is((select count(*) from public.part_purchases where part_id = :'filtre'), 4::bigint,
          'Quatre achats sur la pièce');

-- ---------------------------------------------------------------- Sans référence constructeur
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price, brand,
                             manufacturer_ref)
values ('51000000-0000-0000-0000-000000000005', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Courroie d''alternateur', 1, 38.50, 'Gates', '8PK1795');
select part_id as courroie from public.ro_lines where id = '51000000-0000-0000-0000-000000000005' \gset
select isnt(:'courroie'::uuid, :'filtre'::uuid, 'Référence inconnue : nouvelle pièce');
select is((select count(*) from public.part_references where part_id = :'courroie' and kind = 'oem'), 0::bigint,
          'Pièce sans référence constructeur');

-- ---------------------------------------------------------------- Ligne sans référence ni pièce
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price)
values ('51000000-0000-0000-0000-000000000006', '50000000-0000-0000-0000-000000000189', 'done', 'part',
        'Divers', 1, 5);
select is((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000006'), null,
          'Sans référence : aucune pièce créée');
select is((select count(*) from public.part_purchases where ro_line_id = '51000000-0000-0000-0000-000000000006'),
          0::bigint, 'Sans pièce : pas d''achat');

-- ---------------------------------------------------------------- L'achat suit la ligne
update public.ro_lines set purchase_price = 13.20, quantity = 3
where id = '51000000-0000-0000-0000-000000000001';
select results_eq(
  $$ select unit_price, quantity, purchased_on from public.part_purchases
     where ro_line_id = '51000000-0000-0000-0000-000000000001' $$,
  $$ values (13.20::numeric(12,2), 3::numeric(10,2), date '2026-12-03') $$,
  'Ligne modifiée : achat mis à jour, toujours daté du jour d''ajout');
update public.ro_lines set purchase_price = null where id = '51000000-0000-0000-0000-000000000003';
select is((select count(*) from public.part_purchases where ro_line_id = '51000000-0000-0000-0000-000000000003'),
          0::bigint, 'Prix d''achat retiré : plus d''achat');
delete from public.ro_lines where id = '51000000-0000-0000-0000-000000000004';
select is((select count(*) from public.part_purchases where part_id = :'filtre'), 2::bigint,
          'Ligne supprimée : son achat disparaît');

-- ---------------------------------------------------------------- Un devis n'est jamais un achat
select count(*) as before from public.part_purchases \gset
insert into public.quotes (id, client_id, vehicle_id, vehicle_type)
values ('60000000-0000-0000-0000-000000000189', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl');
insert into public.quote_lines (quote_id, position, line_type, description, unit_price, quantity, purchase_price,
                                part_id, manufacturer_ref)
values ('60000000-0000-0000-0000-000000000189', 1, 'part', 'Filtre à huile', 24.80, 1, 11.00, :'filtre', 'HU 711');
select is((select count(*) from public.part_purchases), :'before'::bigint, 'Ligne de devis : pas d''achat');

-- ---------------------------------------------------------------- Pièce d'une saisie du bureau
select results_eq($$ select part_id, created from public.resolve_part('Filtre', '5010477842') $$,
                  format($$ values (%L::uuid, false) $$, :'filtre'),
                  'Référence constructeur connue : pièce existante');
select is((select created from public.resolve_part('Kit de visserie')), true,
          'Sans référence, désignation inconnue : nouvelle pièce');
select is((select part_id from public.resolve_part('kit de visserie ')),
          (select id from public.parts where designation = 'Kit de visserie'),
          'Sans référence, même désignation : même pièce');
select is((select created from public.resolve_part('Plaquettes AV', null, 'TRW', 'GDB5089')), true,
          'Référence inconnue : nouvelle pièce');
select is((select count(*) from public.part_references where ref = 'GDB5089' and brand = 'TRW'), 1::bigint,
          'Sa référence de marque est apprise');

-- ---------------------------------------------------------------- Droits
select is((select count(*) from public.part_purchases), 3::bigint, 'La réception voit les achats');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000f1');  -- comptable
select is((select count(*) from public.part_purchases), 3::bigint, 'Le comptable voit les achats');
select throws_ok($$ select * from public.resolve_part('Filtre', '1234') $$, '42501',
                 'Base de pièces modifiable par le bureau seulement', 'Le comptable ne crée pas de pièce');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicien
select is((select count(*) from public.part_purchases), 0::bigint, 'Le technicien ne voit pas les achats');
select throws_ok($$ insert into public.part_references (part_id, kind, ref) values (gen_random_uuid(), 'oem', 'X1') $$,
                 '42501', null, 'Références écrites par la base seulement');
reset role;

-- ---------------------------------------------------------------- Fiche regroupée : ses lignes comptent
insert into public.parts (id, designation, merged_into_id, is_active)
values ('9c000000-0000-0000-0000-000000000189', 'Filtre (ancienne fiche)', :'filtre', false);
insert into public.quotes (id, client_id, vehicle_id, vehicle_type)
values ('60000000-0000-0000-0000-000000000190', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl');
insert into public.quote_lines (quote_id, position, line_type, description, unit_price, quantity, part_id)
values ('60000000-0000-0000-0000-000000000190', 1, 'part', 'Filtre', 24.80, 1, '9c000000-0000-0000-0000-000000000189');
select is((select quotes_count from public.v_part_stats where id = :'filtre'), 2::bigint,
          'Ligne d''une fiche regroupée : comptée pour la pièce gardée');

select * from finish();
rollback;
