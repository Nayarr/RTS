-- =============================================================================
-- Agent Direction : recherches libres (SQL), lecture seule, sans donnée sensible
-- =============================================================================
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

\ir helpers/fixtures.psql

-- Structure donnée à l'agent (supabase/functions/agent/schema.ts, comparée par agent-schema.test.ts)
create temp table structure (vue text, colonnes text);
insert into structure values
  ('avoirs', 'numero, facture_id, emis_le, motif, montant_ht, montant_ttc'),
  ('chiffre_affaires', 'facture_id, numero, jour, client_id, ordre_id, type, ca_ht, main_oeuvre_ht, pieces_ht, marge_pieces_ht, heures_facturees, activite'),
  ('clients', 'id, nom, genre, contact, email, telephone, adresse, pays, type_compte, remise_pct, taux_horaire, notes, cree_le, archive'),
  ('conges', 'technicien_id, technicien, type, du, au, statut'),
  ('consommables', 'id, nom, unite, stock, seuil, prix_achat_ht, prix_vente_ht'),
  ('consommables_mouvements', 'consommable_id, jour, quantite, motif, ordre_id'),
  ('contrats', 'id, client_id, client, prestation, tous_les_mois, tous_les_km, prix_mensuel_ht, debut_le, fin_le, actif'),
  ('contrats_vehicules', 'contrat_id, vehicule_id, plaque, dernier_entretien_le, km_depuis, rdv_pris, entretien_a_faire'),
  ('devis', 'id, numero, statut, client_id, vehicule_id, ordre_id, ordre_cree_id, client, plaque, total_ht, total_ttc, cree_le, envoye_le, accepte_le, refuse_le, valable_jusqu_au, transforme_en_or, abandonne_le, raison_abandon'),
  ('devis_lignes', 'devis_id, partie, type, description, categorie, quantite, prix_unitaire_ht, net_ht, prix_achat_ht'),
  ('factures', 'id, numero, statut, client_id, client, vehicule, km, emise_le, echeance, total_ht, total_ttc, paye_ttc, avoirs_ttc, reste_du_ttc, etat_paiement, dernier_paiement_le, nb_relances, derniere_relance_le, location_id, contrat_id, hors_stats'),
  ('factures_lignes', 'facture_id, ordre_id, type, description, categorie, quantite, prix_unitaire_ht, remise_pct, net_ht, prix_achat_ht, marque, ref_fabricant, fournisseur'),
  ('factures_ordres', 'facture_id, ordre_id'),
  ('flotte', 'id, plaque, marque, modele, categorie, km, prix_jour_ht, prix_mois_ht, ct_echeance, assurance_echeance, en_maintenance, actif, vendu_le'),
  ('forfaits', 'id, nom, categorie, heures_bareme, prix_ht'),
  ('fournisseurs', 'id, nom, email, telephone'),
  ('garanties', 'ordre_id, vehicule_id, client_id, piece, marque, reference, fournisseur, montant_ht, motif, statut, creee_le'),
  ('locations', 'id, numero, genre, statut, client_id, client, flotte_id, plaque, ordre_id, depart_le, retour_prevu_le, rendu_le, en_retard, montant_estime_ht'),
  ('mails_recus', 'id, client_id, boite, recu_le, categorie, urgence, reponse_attendue, traite_le'),
  ('ordres', 'id, numero, statut, client_id, vehicule_id, client, plaque, type_vehicule, km, travaux_demandes, technicien_id, technicien, intervention, lieu_depannage, km_depannage, prevu_le, prevu_jusqu_au, heure_debut, cree_le, termine_le, heures_pointees, heures_declarees, pieces_a_commander, pieces_attendues, contrat_id, devis_origine_id, sav_de_l_or_id, sav_responsable'),
  ('ordres_consommables', 'ordre_id, consommable, quantite, unite, prix_vente_ht, prix_achat_ht'),
  ('ordres_lignes', 'id, ordre_id, etat, type, description, categorie, heures_estimees, heures_facturees, quantite, prix_unitaire_ht, prix_achat_ht, marque, ref_fabricant, commande, fournisseur, ajoutee_le'),
  ('paiements', 'facture_id, montant_ttc, moyen, paye_le, note'),
  ('pieces_catalogue', 'id, designation, marque, ref_fabricant, ref_constructeur, fournisseur, prix_achat_ht, prix_vente_ht, pneu'),
  ('pneus', 'id, categorie, dimension, profil, marque, modele, etat, fournisseur, prix_achat_ht, prix_vente_ht, stock, disponible, vendus_90j'),
  ('pneus_mouvements', 'pneu_id, jour, quantite, motif, ordre_id, facture_id'),
  ('pointages', 'technicien_id, technicien, jour, heures, heures_sup, retard_min, anomalies'),
  ('relances_echeances', 'vehicule_id, controle, relance_le'),
  ('rendez_vous', 'id, client_id, vehicule_id, client, plaque, jour, jusqu_au, heure, motif, statut, technicien, ordre_id'),
  ('sous_traitance', 'ordre_id, prestation, fournisseur, cout_ht, revente_ht, envoye_le, retour_prevu_le, revenu_le, statut'),
  ('techniciens', 'id, nom, actif, groupe_repos'),
  ('temps_passes', 'ordre_id, technicien_id, technicien, jour, heures, en_cours'),
  ('vehicules', 'id, client_id, plaque, type, marque, modele, vin, premiere_immatriculation, ct_echeance, hayon_echeance, antipollution_echeance, dernier_km, derniere_visite, notes, archive'),
  ('vidanges_hors_atelier', 'vehicule_id, faite_le, km');
select results_eq(
  $$ select table_name::text collate "C", string_agg(column_name, ', ' order by ordinal_position) collate "C"
     from information_schema.columns where table_schema = 'agent_lecture' group by 1 order by 1 $$,
  $$ select vue collate "C", colonnes collate "C" from structure order by 1 $$,
  'les vues lisibles sont exactement celles décrites à l''agent');

select is((select rolcanlogin or rolbypassrls or rolsuper from pg_roles where rolname = 'agent_lecture'), false,
  'le rôle de lecture ne peut ni se connecter ni passer outre les règles d''accès');
select is((select proowner::regrole::text from pg_proc where proname = 'agent_sql'), 'agent_lecture',
  'la requête libre s''exécute avec le rôle de lecture');
select is((select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'v', 'm', 'p')
             and has_table_privilege('agent_lecture', c.oid, 'select, insert, update, delete')), 0::bigint,
  'le rôle de lecture n''a aucun droit sur les tables de l''appli');
select is(has_schema_privilege('agent_lecture', 'public', 'create'), false, 'le rôle de lecture ne crée rien');

-- ---------- Direction ----------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000d1');
select is(public.agent_sql($q$select c.nom, count(v.id) as vehicules from clients c
                              left join vehicules v on v.client_id = c.id
                              where c.id::text like '20000000-0000-0000-0000-00000000000%'
                              group by c.nom order by c.nom;$q$)::jsonb,
  '[{"nom": "Logistique Martin", "vehicules": 1}, {"nom": "Transports Dupont", "vehicules": 2}]'::jsonb,
  'recherche croisée clients et véhicules');
select is(public.agent_sql($q$select nom from clients where nom = 'l''eau (--; "x"'$q$)::jsonb, '[]'::jsonb,
  'un texte cherché peut contenir n''importe quel signe');
select is(json_array_length(public.agent_sql('select n from generate_series(1, 1000) n')), 201,
  '201 lignes lues au plus (200 gardées)');

select throws_ok($q$select public.agent_sql($s$select * from public.profiles$s$)$q$, '42501', null, 'refusé : table de lappli');
select throws_ok($q$select public.agent_sql($s$select public_token from public.v_invoices_overview$s$)$q$, '42501', null, 'refusé : vue de lappli (jetons)');
select throws_ok($q$select public.agent_sql($s$select * from public.employee_salaries$s$)$q$, '42501', null, 'refusé : salaires');
select throws_ok($q$select public.agent_sql($s$select * from public.technician_pins$s$)$q$, '42501', null, 'refusé : codes de la borne');
select throws_ok($q$select public.agent_sql($s$select * from public.driving_licenses$s$)$q$, '42501', null, 'refusé : permis de conduire');
select throws_ok($q$select public.agent_sql($s$select * from auth.users$s$)$q$, '42501', null, 'refusé : comptes');
select throws_ok($q$select public.agent_sql($s$select * from pg_catalog.pg_roles$s$)$q$, '22023', null, 'refusé : catalogue de la base');
select throws_ok($q$select public.agent_sql($s$select * from information_schema.tables$s$)$q$, '22023', null, 'refusé : catalogue standard');
select throws_ok($q$select public.agent_sql($s$delete from clients$s$)$q$, '22023', null, 'refusé : suppression');
select throws_ok($q$select public.agent_sql($s$update clients set nom = 'x'$s$)$q$, '22023', null, 'refusé : modification');
select throws_ok($q$select public.agent_sql($s$select 1; delete from clients$s$)$q$, '22023', null, 'refusé : deux requêtes');
select throws_ok($q$select public.agent_sql($s$with x as (delete from clients returning id) select * from x$s$)$q$, '0A000', null, 'refusé : suppression dans un WITH');
select throws_ok($q$select public.agent_sql($s$select * from clients) r) q union select (select 1$s$)$q$, '42601', null, 'refusé : sous-requête refermée');
select throws_ok($q$select public.agent_sql($s$select set_config ('role', 'postgres', true)$s$)$q$, '22023', null, 'refusé : changement de rôle');
select throws_ok($q$select public.agent_sql($s$select query_to_xml('select 1', true, true, '')$s$)$q$, '22023', null, 'refusé : requête cachée dans une fonction');
select throws_ok($q$select public.agent_sql($s$select current_setting('request.jwt.claims')$s$)$q$, '22023', null, 'refusé : réglage de session');
select throws_ok($q$select public.agent_sql($s$select * from agent_sources.invoices_overview()$s$)$q$, '22023', null, 'refusé : fonction interne');
select throws_ok($q$select public.agent_sql($s$select public.delete_payment('x')$s$)$q$, '22023', null, 'refusé : fonction de lappli');
select throws_ok($q$select public.agent_sql($s$select * from clients -- fin$s$)$q$, '22023', null, 'refusé : commentaire');
select throws_ok($q$select public.agent_sql($s$select * from clients /* x */$s$)$q$, '22023', null, 'refusé : commentaire en bloc');
select throws_ok($q$select public.agent_sql($s$select * from "clients"$s$)$q$, '22023', null, 'refusé : guillemets doubles');
select throws_ok($q$select public.agent_sql($s$select E'\\x'$s$)$q$, '22023', null, 'refusé : texte échappé');
select throws_ok($q$select public.agent_sql($s$select * into copie from clients$s$)$q$, '42601', null, 'refusé : copie dans une table');
select throws_ok($q$select public.agent_sql($s$select 'abc$s$)$q$, '22023', null, 'refusé : apostrophe ouverte');

-- ---------- Autres rôles ----------
select pg_temp.act_as('00000000-0000-0000-0000-0000000000e1');
select throws_ok('select public.agent_sql(''select 1'')', '42501', 'Accès refusé : réservé à la direction',
  'refusé à la réception');
select pg_temp.act_as('00000000-0000-0000-0000-0000000000a1');
select throws_ok('select public.agent_sql(''select 1'')', '42501', 'Accès refusé : réservé à la direction',
  'refusé aux techniciens');
select pg_temp.act_as_anon();
select throws_ok('select public.agent_sql(''select 1'')', '42501', null, 'refusé sans connexion');

select * from finish();
rollback;
