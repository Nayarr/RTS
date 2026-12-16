-- =============================================================================
-- Forfaits à la création d'un OR : lignes « forfait » des travaux effectués, et prix montrés
-- au client sur la borne de signature et sur la page du lien e-mail
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(27);

\ir helpers/fixtures.psql

insert into public.service_packages (id, name, category, standard_hours, price, quote_only, is_active) values
  ('70000000-0000-0000-0000-000000001911', 'Remplacement barre de direction', 'pl', 2, 180, false, true),
  ('70000000-0000-0000-0000-000000001913', 'Forfait pneus (devis)', 'pl', 0, 35, true, true),
  ('70000000-0000-0000-0000-000000001914', 'Ancien forfait', 'pl', 1, 90, false, false);
insert into public.service_packages (id, name, category, standard_hours, price, details) values
  ('70000000-0000-0000-0000-000000001912', 'Remplacement kit accessoires', 'pl', 3, 270, 'Kit, montage et réglage');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception

-- ---------------------------------------------------------------- Création
select (public.create_repair_order(
  p_plate => 'AB-123-CD', p_vehicle_type => 'pl', p_client_name => 'Transports Dupont',
  p_requested_work => 'Bruit au freinage à l''arrière',
  p_package_ids => array['70000000-0000-0000-0000-000000001911', '70000000-0000-0000-0000-000000001912']::uuid[]
)).id as mixed \gset

select is((select requested_work from public.repair_orders where id = :'mixed'),
  E'Remplacement barre de direction\nRemplacement kit accessoires\nBruit au freinage à l''arrière',
  'Liste des tâches : les forfaits d''abord, puis les tâches libres');
select results_eq(
  format($$ select position, line_type::text, description, unit_price, standard_hours, billed_hours, package_id::text
            from public.ro_lines where repair_order_id = %L and kind = 'done' order by position $$, :'mixed'),
  $$ values (0, 'package', 'Remplacement barre de direction', 180.00::numeric(12,2), 2.00::numeric(6,2), 2.00::numeric(6,2),
             '70000000-0000-0000-0000-000000001911'),
            (1, 'package', E'Remplacement kit accessoires\nKit, montage et réglage', 270.00::numeric(12,2), 3.00::numeric(6,2), 3.00::numeric(6,2),
             '70000000-0000-0000-0000-000000001912'),
            (2, 'labor', 'Bruit au freinage à l''arrière', null::numeric(12,2), null::numeric(6,2), null::numeric(6,2), null) $$,
  'Forfaits en lignes « forfait » (prix et barème du catalogue), tâche libre en main d''œuvre');
select is((select count(*)::integer from public.ro_lines
           where repair_order_id = :'mixed' and line_type = 'package' and estimated_hours is null), 2,
  'Temps réel des forfaits à saisir par le technicien');

select (public.create_repair_order(
  p_plate => 'AB-123-CD', p_vehicle_type => 'pl', p_client_name => 'Transports Dupont', p_requested_work => '  ',
  p_package_ids => array['70000000-0000-0000-0000-000000001912', '70000000-0000-0000-0000-000000001911']::uuid[]
)).id as only_packages \gset
select is((select requested_work from public.repair_orders where id = :'only_packages'),
  E'Remplacement kit accessoires\nRemplacement barre de direction', 'Tout au forfait : pas de tâche libre exigée');
select is((select count(*)::integer from public.ro_lines where repair_order_id = :'only_packages' and line_type = 'labor'), 0,
  'Aucune tâche de main d''œuvre en double des forfaits');
select is((select string_agg(description, ' / ' order by position) from public.ro_lines
           where repair_order_id = :'only_packages'),
  E'Remplacement kit accessoires\nKit, montage et réglage / Remplacement barre de direction',
  'Forfaits dans l''ordre choisi, avec leur contenu');

select (public.create_repair_order(
  p_plate => 'AB-123-CD', p_vehicle_type => 'pl', p_client_name => 'Transports Dupont', p_requested_work => 'Vidange'
)).id as plain \gset
select is((select string_agg(line_type::text || ':' || description, ' / ') from public.ro_lines where repair_order_id = :'plain'),
  'labor:Vidange', 'Sans forfait : création inchangée');

select throws_ok($$ select public.create_repair_order(p_plate => 'AB-123-CD', p_vehicle_type => 'pl',
                     p_client_name => '', p_requested_work => '', p_package_ids => '{}'::uuid[]) $$,
  '22023', 'Indique la tâche à faire', 'Ni tâche ni forfait : refusé');
select throws_ok($$ select public.create_repair_order(p_plate => 'AB-123-CD', p_vehicle_type => 'pl',
                     p_client_name => '', p_requested_work => '',
                     p_package_ids => array['70000000-0000-0000-0000-000000001913']::uuid[]) $$,
  '22023', 'Forfait introuvable ou inactif', 'Forfait « devis seulement » (pneus) refusé');
select throws_ok($$ select public.create_repair_order(p_plate => 'AB-123-CD', p_vehicle_type => 'pl',
                     p_client_name => '', p_requested_work => '',
                     p_package_ids => array['70000000-0000-0000-0000-000000001914']::uuid[]) $$,
  '22023', 'Forfait introuvable ou inactif', 'Forfait inactif refusé');
select throws_ok($$ select public.create_repair_order(p_plate => 'AB-123-CD', p_vehicle_type => 'pl',
                     p_client_name => '', p_requested_work => '',
                     p_package_ids => array['70000000-0000-0000-0000-000000001911',
                                            '70000000-0000-0000-0000-000000001911']::uuid[]) $$,
  '22023', 'Un forfait est en double', 'Même forfait deux fois : refusé');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');  -- technicienne
select throws_ok($$ select public.create_repair_order(p_plate => 'AB-123-CD', p_vehicle_type => 'pl',
                     p_client_name => '', p_requested_work => '',
                     p_package_ids => array['70000000-0000-0000-0000-000000001911']::uuid[]) $$,
  '42501', null, 'Seul le bureau crée un OR');
select throws_ok(format($$ select public.repair_order_packages_summary(%L) $$, :'mixed'),
  '42501', null, 'Résumé des forfaits : pas d''appel direct');

-- ---------------------------------------------------------------- Résumé pour la signature
reset role;
select is(public.repair_order_packages_summary(:'mixed'),
  jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('name', 'Remplacement barre de direction', 'price', 180.00),
                               jsonb_build_object('name', 'Remplacement kit accessoires', 'price', 270.00)),
    'tasks', jsonb_build_array('Bruit au freinage à l''arrière'),
    'vat_rate', 20.00),
  'OR mixte : forfaits et prix, autres tâches, TVA de l''atelier');
select is(public.repair_order_packages_summary(:'only_packages') -> 'tasks', '[]'::jsonb,
  'Tout au forfait : aucune autre tâche');
select is(public.repair_order_packages_summary(:'plain'), null, 'Sans forfait : pas de résumé');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- le bureau change le prix avant signature
update public.ro_lines set unit_price = 160, discount_percent = 10
where repair_order_id = :'mixed' and package_id = '70000000-0000-0000-0000-000000001911';
-- Client allemand vérifié par VIES (posé comme la fonction « vat-check »)
select set_config('rts.system', 'on', true);
update public.clients set vat_number = 'DE123456789', vat_status = 'valid' where id = '20000000-0000-0000-0000-000000000001';
select set_config('rts.system', '', true);
reset role;
select is(public.repair_order_packages_summary(:'mixed') -> 'items' -> 0 ->> 'price', '144.00',
  'Prix modifié par le bureau (remise comprise) : le client voit ce prix');

select is((public.repair_order_packages_summary(:'mixed') ->> 'vat_rate')::numeric,
  0::numeric,
  'Client exonéré de TVA : taux à 0');
update public.clients set vat_number = null where id = '20000000-0000-0000-0000-000000000001';

-- ---------------------------------------------------------------- Borne de signature
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_repair_order_signature(:'only_packages', 'kiosk') as kiosk \gset
select public.request_repair_order_signature(:'plain', 'kiosk') as kiosk_plain \gset

select pg_temp.act_as('00000000-0000-0000-0000-0000000000c2');  -- borne de signature
select is((select x -> 'packages' -> 'items' from jsonb_array_elements(public.kiosk_pending_signatures()) x
           where x ->> 'id' = :'kiosk'::jsonb ->> 'id'),
  jsonb_build_array(jsonb_build_object('name', 'Remplacement kit accessoires', 'price', 270.00),
                    jsonb_build_object('name', 'Remplacement barre de direction', 'price', 180.00)),
  'Borne : forfaits et prix dans la liste des demandes');
select is(public.kiosk_signature_json((:'kiosk'::jsonb ->> 'id')::uuid) -> 'packages' -> 'tasks', '[]'::jsonb,
  'Borne : fenêtre de signature avec les forfaits');
select is((select x -> 'packages' from jsonb_array_elements(public.kiosk_pending_signatures()) x
           where x ->> 'id' = :'kiosk_plain'::jsonb ->> 'id'), 'null'::jsonb,
  'Borne : OR sans forfait inchangé');
select ok(public.kiosk_pending_signature() ? 'packages', 'Borne (ancienne demande unique) : forfaits aussi');

-- ---------------------------------------------------------------- Lien de signature par e-mail
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.request_repair_order_signature(:'mixed', 'email') ->> 'token' as token \gset
select pg_temp.act_as_anon();
select is(public.public_get_document(:'token') -> 'packages' -> 'tasks',
  jsonb_build_array('Bruit au freinage à l''arrière'), 'Page du lien : autres tâches au temps passé');
select is(jsonb_array_length(public.public_get_document(:'token') -> 'packages' -> 'items'), 2,
  'Page du lien : forfaits et prix');

-- ---------------------------------------------------------------- Copie d'un OR
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select public.duplicate_repair_order(:'mixed') as copy \gset
select is((select string_agg(line_type::text || ':' || description || ':' || coalesce(unit_price::text, '-'), ' / ' order by position)
           from public.ro_lines where repair_order_id = :'copy'),
  E'package:Remplacement barre de direction:160.00 / package:Remplacement kit accessoires\nKit, montage et réglage:270.00 / labor:Bruit au freinage à l''arrière:-',
  'Copie : forfaits repris avec leur prix, tâche libre recréée, sans doublon');
select is((select count(*)::integer from public.ro_lines where repair_order_id = :'copy' and line_type = 'labor'), 1,
  'Copie : les forfaits ne deviennent pas des tâches sans prix');

reset role;
select is((select count(*)::integer from public.ro_lines where repair_order_id = :'mixed'), 3,
  'OR mixte : 2 forfaits et 1 tâche, rien de plus');

select * from finish();
rollback;
