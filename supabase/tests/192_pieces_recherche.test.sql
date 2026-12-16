-- =============================================================================
-- Pièces : recherche par n'importe quelle référence, ajout d'une référence, fusion (direction)
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(19);

\ir helpers/fixtures.psql

insert into public.repair_orders (id, vehicle_id, requested_work, technician_id)
values ('50000000-0000-0000-0000-000000000190', '30000000-0000-0000-0000-000000000001', 'Courroie',
        '10000000-0000-0000-0000-0000000000a1');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
insert into public.parts (id, designation, oem_ref, brand, manufacturer_ref, sale_price) values
  ('9c000000-0000-0000-0000-000000000191', 'Courroie 8PK1795', '7420861245', 'Contitech', '8PK1795 K', 69),
  ('9c000000-0000-0000-0000-000000000192', 'Courroie d''alternateur', null, 'Gates', '8PK1795', null);
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, quantity, purchase_price, brand,
                             manufacturer_ref, part_id)
values ('51000000-0000-0000-0000-000000000191', '50000000-0000-0000-0000-000000000190', 'done', 'part',
        'Courroie', 1, 38.50, 'Gates', '8PK1795', '9c000000-0000-0000-0000-000000000192');
insert into public.quotes (id, client_id, vehicle_id, vehicle_type)
values ('60000000-0000-0000-0000-000000000191', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl');
insert into public.quote_lines (id, quote_id, position, line_type, description, unit_price, quantity, part_id)
values ('61000000-0000-0000-0000-000000000191', '60000000-0000-0000-0000-000000000191', 1, 'part', 'Courroie', 69, 1,
        '9c000000-0000-0000-0000-000000000192');

-- ---------------------------------------------------------------- Recherche
select is((select array_agg(designation order by designation) from public.search_parts('8pk-1795')),
          array['Courroie 8PK1795', 'Courroie d''alternateur'], 'Référence de marque trouvée sans séparateurs');
select is((select array_agg(designation) from public.search_parts('7420 861 245')),
          array['Courroie 8PK1795'], 'Référence constructeur trouvée');
select is((select designation from public.search_parts('8PK1795') limit 1), 'Courroie d''alternateur',
          'Référence exacte en premier');
select is((select array_agg(designation) from public.search_parts('gates')),
          array['Courroie d''alternateur'], 'Recherche par la marque d''une référence');

-- ---------------------------------------------------------------- Ajout d'une référence
select isnt(public.add_part_reference('9c000000-0000-0000-0000-000000000191', 'SKF VKMV 8PK1795'::text, 'SKF'),
            null, 'Référence de marque ajoutée');
select is((select count(*) from public.part_references
           where part_id = '9c000000-0000-0000-0000-000000000191' and brand = 'SKF'), 1::bigint,
          'Elle est sur la pièce');
select throws_ok($$ select public.add_part_reference('9c000000-0000-0000-0000-000000000191', '8PK 1795', 'gates') $$,
                 '23505', 'Référence déjà sur la pièce « Courroie d''alternateur » : fusionne les deux fiches',
                 'Référence déjà sur une autre pièce : refusée, fusion proposée');
select throws_ok($$ select public.add_part_reference('9c000000-0000-0000-0000-000000000191', 'NC') $$,
                 '22023', 'Référence d''au moins 3 caractères dont un chiffre', 'Référence sans chiffre refusée');
select public.add_part_reference('9c000000-0000-0000-0000-000000000192', '1234 567');
select is((select oem_ref from public.parts where id = '9c000000-0000-0000-0000-000000000192'), '1234 567',
          'Première référence constructeur : celle de la fiche');
select public.remove_part_reference((select id from public.part_references where ref = '1234 567'));
select is((select oem_ref from public.parts where id = '9c000000-0000-0000-0000-000000000192'), null,
          'Référence retirée : plus sur la fiche');

-- ---------------------------------------------------------------- Fusion : direction seulement
select throws_ok($$ select public.merge_parts('9c000000-0000-0000-0000-000000000192', '9c000000-0000-0000-0000-000000000191') $$,
                 '42501', 'Fusion des pièces réservée à la direction', 'La réception ne fusionne pas');
-- Devis accepté : la ligne suit quand même la pièce gardée
reset role;
update public.quotes set status = 'accepted' where id = '60000000-0000-0000-0000-000000000191';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');  -- direction
select lives_ok($$ select public.merge_parts('9c000000-0000-0000-0000-000000000192', '9c000000-0000-0000-0000-000000000191') $$,
                'La direction fusionne');
select results_eq($$ select merged_into_id, is_active from public.parts where id = '9c000000-0000-0000-0000-000000000192' $$,
                  $$ values ('9c000000-0000-0000-0000-000000000191'::uuid, false) $$,
                  'Fiche fusionnée : inactive, rattachée à la pièce gardée');
select is((select count(*) from public.part_references where part_id = '9c000000-0000-0000-0000-000000000191'),
          4::bigint, 'Les références passent sur la pièce gardée');
select is((select part_id from public.part_purchases where ro_line_id = '51000000-0000-0000-0000-000000000191'),
          '9c000000-0000-0000-0000-000000000191'::uuid, 'Les achats aussi');
select is((select part_id from public.ro_lines where id = '51000000-0000-0000-0000-000000000191'),
          '9c000000-0000-0000-0000-000000000191'::uuid, 'Ligne d''OR : pointe vers la pièce gardée');
select is((select part_id from public.quote_lines where id = '61000000-0000-0000-0000-000000000191'),
          '9c000000-0000-0000-0000-000000000191'::uuid, 'Ligne de devis accepté : aussi');
select is((select count(*) from public.search_parts('courroie')), 1::bigint, 'La fiche fusionnée disparaît');
select throws_ok($$ select public.merge_parts('9c000000-0000-0000-0000-000000000191', '9c000000-0000-0000-0000-000000000191') $$,
                 '22023', 'Choisis une autre pièce', 'Une pièce ne se fusionne pas avec elle-même');

select * from finish();
rollback;
