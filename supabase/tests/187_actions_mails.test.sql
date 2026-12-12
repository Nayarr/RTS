-- =============================================================================
-- Mails reçus : actions proposées par l'agent, vérifiées par la base, appliquées par le bureau
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(36);

\ir helpers/fixtures.psql

-- Échéances lues : à venir et cohérentes
select (public.paris_date(now()) + interval '6 months')::date as ct \gset
select (public.paris_date(now()) + interval '1 year')::date as tachy \gset
select (public.paris_date(now()) + interval '8 months')::date as newct \gset

insert into public.inbox_emails (id, provider_id, mailbox, from_address, from_name, subject, received_at, client_id) values
  ('70000000-0000-0000-0000-000000000001', 're_a1', 'direction@rts.fr', 'parc@dupont.fr', 'Transports Dupont',
   'Parc 2027', now(), '20000000-0000-0000-0000-000000000001'),
  ('70000000-0000-0000-0000-000000000002', 're_a2', 'atelier@rts.fr', 'livraisons@ppl.fr', 'PPL',
   'Livraison 4471', now(), null),
  ('70000000-0000-0000-0000-000000000003', 're_a3', 'direction@rts.fr', 'parc@dupont.fr', 'Transports Dupont',
   'CT fait', now(), '20000000-0000-0000-0000-000000000001');

-- 1. Liste de véhicules d'un client
select is(public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000001', jsonb_build_array(
  jsonb_build_object('type', 'vehicule', 'immatriculation', 'gh-482-tk', 'marque', 'Scania', 'modele', 'R 450',
                     'genre', 'pl', 'annee', '2023'),
  jsonb_build_object('type', 'vehicule', 'immatriculation', 'IJ-789-KL', 'marque', 'Renault', 'modele', 'Master'),
  jsonb_build_object('type', 'vehicule', 'immatriculation', 'AB-123-CD', 'marque', 'Volvo'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'GH-482-TK', 'controle', 'ct', 'date', :'ct'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'AB 123 CD', 'controle', 'ct', 'date', :'ct'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'AB-123-CD', 'controle', 'ct', 'date', :'tachy'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'AB-123-CD', 'controle', 'tachygraphe', 'date', :'tachy'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'AB-123-CD', 'controle', 'hayon', 'date', '2020-01-01'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'EF-456-GH', 'controle', 'tachygraphe', 'date', :'tachy'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'IJ-789-KL', 'controle', 'ct', 'date', :'ct'),
  jsonb_build_object('type', 'echeance', 'immatriculation', 'ZZ-999-ZZ', 'controle', 'ct', 'date', :'ct'),
  jsonb_build_object('type', 'kilometrage', 'immatriculation', 'AB-123-CD', 'km', 412300),
  jsonb_build_object('type', 'email_contact', 'email', 'Parc@Dupont.fr', 'libelle', 'Parc'),
  jsonb_build_object('type', 'email_contact', 'email', 'compta@dupont.fr', 'libelle', 'Compta'),
  jsonb_build_object('type', 'email_contact', 'email', 'pas un e-mail')
)), 5, 'Cinq actions proposées (véhicule, CT, tachygraphe, kilométrage, e-mail)');

select results_eq(
  $$ select kind, status, title from public.inbox_mail_actions
      where mail_id = '70000000-0000-0000-0000-000000000001' order by position $$,
  $$ values ('vehicle', 'proposed', 'GH-482-TK · Scania R 450 · poids lourd · 2023'),
            ('vehicle', 'blocked', 'IJ-789-KL · Renault Master'),
            ('deadline', 'proposed', 'AB-123-CD · Contrôle technique'),
            ('deadline', 'proposed', 'AB-123-CD · Tachygraphe'),
            ('deadline', 'blocked', 'IJ-789-KL · Contrôle technique'),
            ('mileage', 'proposed', 'AB-123-CD · 412 300 km'),
            ('contact_email', 'proposed', 'parc@dupont.fr') $$,
  'Un véhicule connu n''est pas recréé ; véhicule ou échéance d''un autre client écartés et signalés ; date passée, remorque au tachygraphe, plaque inconnue et doublons ignorés');
select is((select note from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and position = 5),
  'Véhicule d''un autre client : la base l''a écarté', 'Raison donnée pour une ligne écartée');
select is((select detail from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and position = 1),
  'dans la flotte de Transports Dupont · Contrôle technique ' || to_char(:'ct'::date, 'DD/MM/YYYY'),
  'L''échéance d''un véhicule à créer part avec lui');
select is((select detail from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and position = 3),
  'pas de date → ' || to_char(:'ct'::date, 'DD/MM/YYYY'), 'Ancienne et nouvelle date affichées');
select is((select detail from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and kind = 'mileage'),
  'aucun relevé jusqu''ici', 'Kilométrage : pas de relevé connu');
select is(public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000001', '[]'::jsonb), 0,
  'Une seule proposition par mail');

-- Droits : technicien ni lecture ni application ; le bureau lit
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select is_empty($$ select 1 from public.inbox_mail_actions $$, 'Technicien : aucune action visible');
select throws_ok(
  $$ select public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000001', '{}') $$,
  '42501', null, 'Technicien : ne peut pas appliquer');
select throws_ok($$ select public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000001', '[]') $$,
  '42501', null, 'Propositions réservées au tri (clé de service)');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');  -- réception (bureau)
select is((select count(*) from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001'), 7::bigint,
  'Bureau : propositions visibles');
select throws_ok($$ insert into public.inbox_mail_actions (mail_id, position, kind, title, payload)
                    values ('70000000-0000-0000-0000-000000000001', 99, 'deadline', 'x', '{}') $$,
  '42501', null, 'Aucune écriture directe');

-- Tout sauf l'e-mail, modèle corrigé avant la création
select is(public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000001',
  array(select id from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001'
         and status = 'proposed' and kind <> 'contact_email'),
  (select jsonb_build_object(id::text, jsonb_build_object('model', 'R 500', 'vehicle_type', 'pl'))
     from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and kind = 'vehicle' and status = 'proposed')),
  '{"applied": 4, "failed": 0, "dismissed": 1}'::jsonb, 'Quatre appliquées, l''e-mail décoché écarté');

select results_eq(
  $$ select brand, model, client_id, ct_due_date, notes from public.vehicles where plate = 'GH-482-TK' $$,
  format($$ values ('Scania', 'R 500', '20000000-0000-0000-0000-000000000001'::uuid, %L::date,
                    'Année : 2023 (d''après un mail de Transports Dupont)') $$, :'ct'),
  'Véhicule créé dans la flotte du client, avec le modèle corrigé et son contrôle technique');
select results_eq(
  $$ select ct_due_date, tachograph_due_date, mileage, mileage_source from public.vehicles where plate = 'AB-123-CD' $$,
  format($$ values (%L::date, %L::date, 412300, 'Mail de Transports Dupont') $$, :'ct', :'tachy'),
  'Fiche du véhicule mise à jour : CT, tachygraphe, kilométrage et sa source');
select is((select other_emails from public.clients where id = '20000000-0000-0000-0000-000000000001'), '[]'::jsonb,
  'E-mail écarté : fiche client inchangée');
select results_eq(
  $$ select status, decided_by from public.inbox_mail_actions
      where mail_id = '70000000-0000-0000-0000-000000000001' and kind = 'contact_email' $$,
  $$ values ('dismissed', '00000000-0000-0000-0000-0000000000e1'::uuid) $$, 'Qui a décidé est noté');
select is((select status from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000001' and position = 2),
  'blocked', 'Une ligne écartée par la base le reste');
select throws_ok($$ select public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000001', '{}') $$,
  'P0001', 'Propositions déjà traitées', 'Une seule décision par mail');

-- 2. Bon de livraison et facture d'un fournisseur (reconnu par son domaine)
reset role;
update public.suppliers set email = 'ventes@ppl.fr' where id = '40000000-0000-0000-0000-000000000001';
insert into public.consumables (id, name, unit, sale_price, purchase_price, stock_qty, category) values
  ('90000000-0000-0000-0000-000000000001', 'Test AdBlue Premium', 'L', 2, 1, 10, 'fluid');
insert into public.repair_orders (id, vehicle_id, requested_work, technician_id) values
  ('50000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'Vidange',
   '10000000-0000-0000-0000-0000000000a1');
insert into public.ro_lines (id, repair_order_id, kind, line_type, description, manufacturer_ref, order_status, supplier_id) values
  ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000001', 'done', 'part', 'Filtre à huile',
   'W11102', 'ordered', '40000000-0000-0000-0000-000000000001');
select pg_temp.fake_file('ro_photo') as invoice \gset
select pg_temp.fake_file('ro_photo') as spare \gset

select is(public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000002', jsonb_build_array(
  jsonb_build_object('type', 'piece_recue', 'reference', 'W 111-02', 'designation', 'Filtre à huile Mann', 'quantite', 2,
                     'prix_achat', '18,50'),
  jsonb_build_object('type', 'piece_recue', 'reference', '', 'designation', 'Test AdBlue Premium bidon 10 L', 'quantite', 4, 'prix_achat', 1.2),
  jsonb_build_object('type', 'piece_recue', 'reference', 'CR-88', 'designation', 'Courroie', 'quantite', 1),
  jsonb_build_object('type', 'facture_fournisseur', 'fichier', 'F-1.pdf', 'numero', 'F-88213', 'montant_ttc', 734.88),
  jsonb_build_object('type', 'email_contact', 'email', 'compta@ppl.fr')
), jsonb_build_object('f-1.pdf', :'invoice', 'autre.pdf', :'spare')), 4,
  'Fournisseur : pièce commandée, consommable, pièce à rattacher et facture (le fournisseur a déjà un e-mail)');
select results_eq(
  $$ select kind, title, detail from public.inbox_mail_actions
      where mail_id = '70000000-0000-0000-0000-000000000002' order by position $$,
  $$ values ('part_received', 'Filtre à huile Mann x 2', (select number from public.repair_orders
                where id = '50000000-0000-0000-0000-000000000001') || ' · AB-123-CD · commandée → reçue · achat 18,50 €'),
            ('consumable_stock', 'Test AdBlue Premium x 4', 'stock 10 → 14 · achat 1,20 €'),
            ('part_received', 'Courroie CR-88 x 1', 'aucune commande en attente : choisis l''OR'),
            ('supplier_invoice', 'Facture Pièces Poids Lourds F-88213 · 734,88 € TTC',
             'rangée dans les documents de l''' || (select number from public.repair_orders
                where id = '50000000-0000-0000-0000-000000000001')) $$,
  'Pièce rapprochée de la commande de l''OR (référence normalisée), consommable du stock, facture sur l''OR des pièces');
select isnt((select deleted_at from public.files where id = :'spare'), null, 'Fichier gardé sans action : effacé');
select is((select deleted_at from public.files where id = :'invoice'), null, 'Facture proposée : gardée');

select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000002',
  array(select id from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000002')),
  '{"applied": 3, "failed": 1, "dismissed": 0}'::jsonb, 'Pièce sans OR choisi : échoue, les autres passent');
select is((select note from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000002' and position = 3),
  'Choisis l''OR de cette pièce', 'Raison de l''échec notée');
select results_eq(
  $$ select order_status::text, purchase_price from public.ro_lines where id = '60000000-0000-0000-0000-000000000001' $$,
  $$ values ('received', 18.50::numeric) $$, 'Pièce de l''OR reçue, prix d''achat repris');
select is((select stock_qty from public.consumables where id = '90000000-0000-0000-0000-000000000001'), 14::numeric,
  'Consommable entré en stock');
select is((select reason::text from public.consumable_movements where consumable_id = '90000000-0000-0000-0000-000000000001'),
  'restock', 'Mouvement de stock « réapprovisionnement »');
select results_eq(
  format($$ select repair_order_id, label from public.ro_photos where file_id = %L $$, :'invoice'),
  $$ values ('50000000-0000-0000-0000-000000000001'::uuid, 'Facture Pièces Poids Lourds F-88213') $$,
  'Facture rangée dans les documents de l''OR');

-- Pièce rattachée à l'OR choisi par le bureau
reset role;
insert into public.inbox_emails (id, provider_id, from_address, subject, received_at) values
  ('70000000-0000-0000-0000-000000000004', 're_a4', 'livraisons@ppl.fr', 'Courroie', now());
select is(public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000004', jsonb_build_array(
  jsonb_build_object('type', 'piece_recue', 'reference', 'CR-88', 'designation', 'Courroie', 'quantite', 1, 'prix_achat', 94))), 1,
  'Pièce sans commande proposée');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000004',
  array(select id from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000004'),
  (select jsonb_build_object(id::text, jsonb_build_object('repair_order_id', '50000000-0000-0000-0000-000000000001'))
     from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000004')) ->> 'applied', '1',
  'Pièce rattachée à l''OR choisi');
select results_eq(
  $$ select description, manufacturer_ref, order_status::text, purchase_price, supplier_id from public.ro_lines
      where repair_order_id = '50000000-0000-0000-0000-000000000001' and description = 'Courroie' $$,
  $$ values ('Courroie', 'CR-88', 'received', 94.00::numeric, '40000000-0000-0000-0000-000000000001'::uuid) $$,
  'Ajoutée à l''OR comme pièce reçue, avec son fournisseur');

-- 3. La base revérifie au moment d'appliquer
reset role;
select is(public.propose_inbox_mail_actions('70000000-0000-0000-0000-000000000003', jsonb_build_array(
  jsonb_build_object('type', 'echeance', 'immatriculation', 'AB-123-CD', 'controle', 'ct', 'date', :'newct'),
  jsonb_build_object('type', 'kilometrage', 'immatriculation', 'AB-123-CD', 'km', 420000))), 2,
  'Nouvelle date et nouveau kilométrage proposés');
select is((select detail from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000003' and kind = 'mileage'),
  'dernier relevé 412 300 km, le ' || to_char(public.paris_date(now()), 'DD/MM/YYYY') || ' (mail de Transports Dupont)',
  'Dernier relevé connu rappelé');
update public.vehicles set ct_due_date = (:'newct'::date + 30) where plate = 'AB-123-CD';
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select is(public.apply_inbox_mail_actions('70000000-0000-0000-0000-000000000003',
  array(select id from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000003')) ->> 'failed', '1',
  'Fiche modifiée entre-temps : la date n''est pas appliquée');
select is((select note from public.inbox_mail_actions where mail_id = '70000000-0000-0000-0000-000000000003' and kind = 'deadline'),
  'la fiche a déjà une date plus tardive (' || to_char(:'newct'::date + 30, 'DD/MM/YYYY') || ')', 'Raison notée');

select * from finish();
rollback;
