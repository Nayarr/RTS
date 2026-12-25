-- =============================================================================
-- Bouton « Divers » : catalogue réglé par la direction, lignes suivies du devis accepté à la facture
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

\ir helpers/fixtures.psql

update public.company_settings set supplies_fee_ht = 15;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000002f1', 'compta@test.fr');
insert into public.profiles (id, email, full_name, role, roles) values
  ('00000000-0000-0000-0000-0000000002f1', 'compta@test.fr', 'Compta', 'accountant', '{accountant,technician}');

-- Lignes 'consumable' d'une facture
create function pg_temp.divers(p_invoice_id uuid)
returns table (description text, unit_price numeric)
language sql as $$
  select description, unit_price from public.invoice_lines
  where invoice_id = p_invoice_id and line_type = 'consumable' order by position;
$$;
-- Ligne ajoutée au devis par le bouton « Divers »
create function pg_temp.add_divers(p_quote_id uuid, p_label text, p_price numeric)
returns void
language sql as $$
  insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
  select p_quote_id, 'planned', (select coalesce(max(position), 0) + 1 from public.quote_lines where quote_id = p_quote_id),
         'consumable', m.label, m.quantity, p_price, 20
  from public.misc_lines m where m.label = p_label;
$$;
grant execute on function pg_temp.divers(uuid), pg_temp.add_divers(uuid, text, numeric) to authenticated;

set local session_replication_role = replica;
insert into public.repair_orders (id, number, vehicle_id, client_id, vehicle_type, requested_work, status, created_at)
select ('50000000-0000-0000-0000-00000000233' || n)::uuid, 'OR9233' || n, '30000000-0000-0000-0000-000000000001',
       '20000000-0000-0000-0000-000000000001', 'pl', 'Freins', 'in_progress', now()
from generate_series(1, 5) n;
insert into public.ro_lines (repair_order_id, kind, position, line_type, description, estimated_hours, quantity, unit_price)
select ('50000000-0000-0000-0000-00000000233' || n)::uuid, 'done', 1, 'labor', 'Freins', 2, 1, 90
from generate_series(1, 5) n;
set local session_replication_role = origin;

-- ------------------------------------------------------------ Catalogue : direction
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select results_eq($$ select label, unit_price, quantity, is_active from public.misc_lines order by position, created_at $$,
                  $$ values ('Fournitures et recyclage', null::numeric, 1.00::numeric, true), ('Carburant', null, 1.00, true) $$,
                  'Deux lignes au départ, sans prix recopié');
select lives_ok($$ insert into public.misc_lines (label, unit_price) values ('Câblage électrique', 25) $$,
                'La direction ajoute une ligne');
select is((select label from public.misc_lines order by position desc, created_at desc limit 1), 'Câblage électrique',
          'Nouvelle ligne : en dernier');
select throws_ok($$ insert into public.misc_lines (label) values (' CARBURANT ') $$, '23505', null,
                 'Libellé unique, majuscules et espaces ignorés');
select throws_ok($$ insert into public.misc_lines (label) values ('  ') $$, '23514', null, 'Libellé obligatoire');
select throws_ok($$ insert into public.misc_lines (label, unit_price) values ('Test', -1) $$, '23514', null,
                 'Prix négatif refusé');
select throws_ok($$ insert into public.misc_lines (label, quantity) values ('Test', 0) $$, '23514', null,
                 'Quantité nulle refusée');
select throws_ok($$ insert into public.misc_lines (label, is_supplies) values ('Test', true) $$, '42501', null,
                 'La ligne de fournitures ne se choisit pas');
select throws_ok($$ update public.misc_lines set unit_price = 20 where is_supplies $$, '23514', null,
                 'Fournitures : le prix reste celui des Réglages');
select throws_ok($$ update public.misc_lines set label = 'Petites fournitures' where is_supplies $$, '23514', null,
                 'Fournitures : libellé fixe');
select is_empty($$ delete from public.misc_lines where is_supplies returning id $$, 'Fournitures : ne se supprime pas');
select isnt_empty($$ update public.misc_lines set is_active = false where is_supplies returning id $$,
                  'Fournitures : peut être masquée');
update public.misc_lines set is_active = true where is_supplies;
select lives_ok($$ select public.reorder_misc_lines(array(select id from public.misc_lines order by label)) $$, 'Ordre changé');
select results_eq($$ select label, position from public.misc_lines order by position $$,
                  $$ values ('Câblage électrique', 0), ('Carburant', 1), ('Fournitures et recyclage', 2) $$,
                  'Ordre enregistré');
select throws_ok($$ select public.reorder_misc_lines(array[gen_random_uuid()]) $$, 'P0002', null, 'Ligne inconnue refusée');

-- ------------------------------------------------------------ Catalogue : autres rôles
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception
select is((select count(*)::int from public.misc_lines), 3, 'Réception : lecture');
select throws_ok($$ insert into public.misc_lines (label) values ('Test') $$, '42501', null, 'Réception : pas d''ajout');
select is_empty($$ update public.misc_lines set unit_price = 1 returning id $$, 'Réception : pas de modification');
select is_empty($$ delete from public.misc_lines returning id $$, 'Réception : pas de suppression');
select throws_ok($$ select public.reorder_misc_lines('{}') $$, '42501', null, 'Réception : ordre refusé');
select pg_temp.act_as('00000000-0000-0000-0000-0000000002f1');  -- comptable et technicien
select is((select count(*)::int from public.misc_lines), 3, 'Vue comptable : lecture');
select public.set_active_role('technician');
select is((select count(*)::int from public.misc_lines), 0, 'Même compte, vue technicien : aucun accès');
select pg_temp.act_as_anon();
select throws_ok($$ select * from public.misc_lines $$, '42501', null, 'Anonyme : aucun accès');

-- ------------------------------------------------------------ Devis libre accepté, OR, facture
reset role;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select id as q1 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
select is((select description from public.quote_lines where quote_id = :'q1' and line_type = 'consumable'),
          (select label from public.misc_lines where is_supplies), 'Ligne automatique et ligne Divers : même libellé, même type');
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate)
values (:'q1', 'planned', 1, 'labor', 'Vidange', 2, 80, 20);
-- Ligne automatique enlevée puis remise par Divers
delete from public.quote_lines where quote_id = :'q1' and line_type = 'consumable';
select pg_temp.add_divers(:'q1', 'Fournitures et recyclage', 15);
select pg_temp.add_divers(:'q1', 'Carburant', 60);
select public.set_quote_response(:'q1', 'accepted');
select public.create_repair_order_from_quote(:'q1') as r1 \gset
select is((select count(*)::int from public.ro_lines where repair_order_id = :'r1'), 1,
          'OR : ni tâche ni pièce à commander pour les lignes Divers');
select public.build_invoice_draft(array[:'r1']::uuid[]) as i1 \gset
select results_eq(format($$ select * from pg_temp.divers(%L) $$, :'i1'),
                  $$ values ('Fournitures et recyclage', 15.00::numeric), ('Carburant', 60.00) $$,
                  'Facture : une seule ligne de fournitures, et le carburant');
select is((select total_ht from public.v_invoice_totals where invoice_id = :'i1'),
          (select total_ht from public.v_quote_totals where quote_id = :'q1'), 'Facture au montant du devis accepté');
select is_empty(format($$ select * from public.invoice_missing_quote_lines(%L) $$, :'i1'), 'Rien à signaler');

-- Carburant enlevé du brouillon : signalé, remis à sa place ; les fournitures ne sont pas signalées
delete from public.invoice_lines where invoice_id = :'i1' and line_type = 'consumable';
select results_eq(format($$ select description, net_ht, reason from public.invoice_missing_quote_lines(%L) $$, :'i1'),
                  $$ values ('Carburant', 60.00::numeric, 'missing') $$, 'Carburant enlevé du brouillon : signalé');
select public.add_missing_quote_lines(:'i1', array(select quote_line_id from public.invoice_missing_quote_lines(:'i1')));
select is((select description from public.invoice_lines where invoice_id = :'i1' order by position desc limit 1), 'Carburant',
          'Carburant remis au brouillon, après les travaux');

-- Catalogue modifié : les documents ne bougent pas
update public.misc_lines set label = 'Gazole', unit_price = 99 where label = 'Carburant';
select is((select unit_price from pg_temp.divers(:'i1') where description = 'Carburant'), 60.00::numeric,
          'Ligne du catalogue modifiée : document inchangé');
delete from public.misc_lines where label = 'Gazole';
select is((select count(*)::int from public.quote_lines where quote_id = :'q1' and description = 'Carburant'), 1,
          'Ligne du catalogue supprimée : document inchangé');
insert into public.misc_lines (label) values ('Carburant');
select lives_ok(format($$ select public.issue_invoice(%L) $$, :'i1'), 'Facture émise');
select is((select sum(parts_ht) from public.v_invoice_line_economics where invoice_id = :'i1'), 60.00::numeric,
          'Statistiques : carburant avec les pièces et fournitures');

-- ------------------------------------------------------------ Devis rattaché à un OR existant
select id as q2 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
select pg_temp.add_divers(:'q2', 'Carburant', 30);
select public.set_quote_response(:'q2', 'accepted');
select public.merge_quote_into_repair_order(:'q2', '50000000-0000-0000-0000-000000002331');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002331']::uuid[]) as i2 \gset
select results_eq(format($$ select * from pg_temp.divers(%L) $$, :'i2'),
                  $$ values ('Fournitures et recyclage', 15.00::numeric), ('Carburant', 30.00) $$,
                  'Devis rattaché à un OR : carburant facturé avec cet OR');

-- ------------------------------------------------------------ Devis fait depuis un OR, brouillon déjà fait
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002332') as q3 \gset
select pg_temp.add_divers(:'q3', 'Carburant', 40);
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002332']::uuid[]) as i3 \gset
-- Carburant sans rapport avec le devis, ajouté à la main sur la facture de l'OR d'origine
insert into public.invoice_lines (invoice_id, repair_order_id, position, line_type, description, quantity, unit_price, vat_rate)
values (:'i3', '50000000-0000-0000-0000-000000002332', 5000, 'consumable', 'Carburant', 1, 12, 20);
select public.set_quote_response(:'q3', 'accepted');
select public.create_repair_order_from_quote(:'q3') as r3 \gset
select public.build_invoice_draft(array[:'r3']::uuid[]) as i4 \gset
select results_eq(format($$ select * from pg_temp.divers(%L) $$, :'i4'),
                  $$ values ('Fournitures et recyclage', 15.00::numeric), ('Carburant', 40.00) $$,
                  'Nouvel OR : lignes du devis reprises malgré un autre carburant sur l''OR d''origine');

-- Facture de l'OR d'origine faite après l'accord : une seule fois
select public.build_quote_from_repair_order('50000000-0000-0000-0000-000000002333') as q4 \gset
select pg_temp.add_divers(:'q4', 'Carburant', 40);
select public.set_quote_response(:'q4', 'accepted');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002333']::uuid[]) as i5 \gset
select is((select count(*)::int from pg_temp.divers(:'i5') where description = 'Carburant'), 1, 'OR d''origine : carburant facturé');
update public.invoice_lines set unit_price = 35 where invoice_id = :'i5' and description = 'Carburant';
select public.create_repair_order_from_quote(:'q4') as r4 \gset
select public.build_invoice_draft(array[:'r4']::uuid[]) as i6 \gset
select is_empty(format($$ select * from pg_temp.divers(%L) $$, :'i6'), 'Déjà sur la facture de l''OR d''origine : pas facturé deux fois');
select is_empty(format($$ select * from public.invoice_missing_quote_lines(%L) $$, :'i6'), 'Ni signalé comme manquant');

-- ------------------------------------------------------------ Brouillon fait avant l'accord du client
select id as q5 from public.create_quote('Transports Dupont', 'AB-123-CD', 'pl') \gset
select pg_temp.add_divers(:'q5', 'Carburant', 70);
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002334']::uuid[]) as i7 \gset
select public.set_quote_response(:'q5', 'accepted');
select public.merge_quote_into_repair_order(:'q5', '50000000-0000-0000-0000-000000002334');
select is(public.build_invoice_draft(array['50000000-0000-0000-0000-000000002334']::uuid[]), :'i7'::uuid, 'Brouillon gardé');
select is((select net_ht from public.invoice_missing_quote_lines(:'i7') where description = 'Carburant'), 70.00::numeric,
          'Brouillon d''avant l''accord : carburant signalé, à ajouter');

-- ------------------------------------------------------------ Devis complémentaire avec du carburant seulement
reset role;
set local session_replication_role = replica;
insert into public.quotes (id, client_id, vehicle_id, vehicle_type, status, number, parent_quote_id, complement_repair_order_id)
values ('70000000-0000-0000-0000-000000002331', '20000000-0000-0000-0000-000000000001',
        '30000000-0000-0000-0000-000000000001', 'pl', 'accepted', 'DV92331-1', :'q5', '50000000-0000-0000-0000-000000002335');
insert into public.quote_lines (quote_id, section, position, line_type, description, quantity, unit_price, vat_rate, client_decision) values
  ('70000000-0000-0000-0000-000000002331', 'planned', 1, 'consumable', 'Carburant', 1, 20, 20, 'accepted'),
  ('70000000-0000-0000-0000-000000002331', 'planned', 2, 'consumable', 'Câblage électrique', 1, 25, 20, 'refused');
set local session_replication_role = origin;
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select public.build_invoice_draft(array['50000000-0000-0000-0000-000000002335']::uuid[]) as i8 \gset
select set_eq(format($$ select * from pg_temp.divers(%L) $$, :'i8'),
              $$ values ('Fournitures et recyclage', 15.00::numeric), ('Carburant', 20.00) $$,
              'Complémentaire : carburant accepté ajouté, fournitures des Réglages gardées, ligne refusée absente');

reset role;
select is(has_function_privilege('authenticated', 'public.is_supplies_label(text)', 'execute')
          or has_function_privilege('anon', 'public.reorder_misc_lines(uuid[])', 'execute'), false,
          'Fonctions internes : pas d''accès par l''API');

select * from finish();
rollback;
