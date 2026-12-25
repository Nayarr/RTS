// Structure de la base donnée à l'agent pour ses recherches libres (outil requete_sql) : les vues
// du schéma agent_lecture, seules lisibles. À tenir à jour avec elles : pgTAP et agent_test.ts
// vérifient que la structure et la base disent la même chose.

/** Vues et colonnes, dans l'ordre de la base. */
export const SQL_VIEWS: Record<string, string> = {
  clients:
    'id, nom, genre, contact, email, telephone, adresse, pays, type_compte, remise_pct, taux_horaire, notes, cree_le, archive',
  vehicules:
    'id, client_id, plaque, type, marque, modele, vin, premiere_immatriculation, ct_echeance, hayon_echeance, antipollution_echeance, dernier_km, derniere_visite, notes, archive',
  vidanges_hors_atelier: 'vehicule_id, faite_le, km',
  relances_echeances: 'vehicule_id, controle, relance_le',
  ordres:
    'id, numero, statut, client_id, vehicule_id, client, plaque, type_vehicule, km, travaux_demandes, technicien_id, technicien, intervention, lieu_depannage, km_depannage, prevu_le, prevu_jusqu_au, heure_debut, cree_le, termine_le, heures_pointees, heures_declarees, pieces_a_commander, pieces_attendues, contrat_id, devis_origine_id, sav_de_l_or_id, sav_responsable',
  ordres_lignes:
    'id, ordre_id, etat, type, description, categorie, heures_estimees, heures_facturees, quantite, prix_unitaire_ht, prix_achat_ht, marque, ref_fabricant, commande, fournisseur, ajoutee_le',
  ordres_consommables: 'ordre_id, consommable, quantite, unite, prix_vente_ht, prix_achat_ht',
  temps_passes: 'ordre_id, technicien_id, technicien, jour, heures, en_cours',
  rendez_vous:
    'id, client_id, vehicule_id, client, plaque, jour, jusqu_au, heure, motif, statut, technicien, ordre_id',
  sous_traitance:
    'ordre_id, prestation, fournisseur, cout_ht, revente_ht, envoye_le, retour_prevu_le, revenu_le, statut',
  garanties:
    'ordre_id, vehicule_id, client_id, piece, marque, reference, fournisseur, montant_ht, motif, statut, creee_le',
  devis:
    'id, numero, statut, client_id, vehicule_id, ordre_id, ordre_cree_id, client, plaque, total_ht, total_ttc, cree_le, envoye_le, accepte_le, refuse_le, valable_jusqu_au, transforme_en_or, abandonne_le, raison_abandon',
  devis_lignes:
    'devis_id, partie, type, description, categorie, quantite, prix_unitaire_ht, net_ht, prix_achat_ht',
  factures:
    'id, numero, statut, client_id, client, vehicule, km, emise_le, echeance, total_ht, total_ttc, paye_ttc, avoirs_ttc, reste_du_ttc, etat_paiement, dernier_paiement_le, nb_relances, derniere_relance_le, location_id, contrat_id, hors_stats',
  factures_ordres: 'facture_id, ordre_id',
  factures_lignes:
    'facture_id, ordre_id, type, description, categorie, quantite, prix_unitaire_ht, remise_pct, net_ht, prix_achat_ht, marque, ref_fabricant, fournisseur',
  chiffre_affaires:
    'facture_id, numero, jour, client_id, ordre_id, type, ca_ht, main_oeuvre_ht, pieces_ht, marge_pieces_ht, heures_facturees, activite',
  paiements: 'facture_id, montant_ttc, moyen, paye_le, note',
  avoirs: 'numero, facture_id, emis_le, motif, montant_ht, montant_ttc',
  techniciens: 'id, nom, actif, groupe_repos',
  pointages: 'technicien_id, technicien, jour, heures, heures_sup, retard_min, anomalies',
  conges: 'technicien_id, technicien, type, du, au, statut',
  pieces_catalogue:
    'id, designation, marque, ref_fabricant, ref_constructeur, fournisseur, prix_achat_ht, prix_vente_ht, pneu',
  fournisseurs: 'id, nom, email, telephone',
  consommables: 'id, nom, unite, stock, seuil, prix_achat_ht, prix_vente_ht',
  consommables_mouvements: 'consommable_id, jour, quantite, motif, ordre_id',
  pneus:
    'id, categorie, dimension, profil, marque, modele, etat, fournisseur, prix_achat_ht, prix_vente_ht, stock, disponible, vendus_90j',
  pneus_mouvements: 'pneu_id, jour, quantite, motif, ordre_id, facture_id',
  forfaits: 'id, nom, categorie, heures_bareme, prix_ht',
  flotte:
    'id, plaque, marque, modele, categorie, km, prix_jour_ht, prix_mois_ht, ct_echeance, assurance_echeance, en_maintenance, actif, vendu_le',
  locations:
    'id, numero, genre, statut, client_id, client, flotte_id, plaque, ordre_id, depart_le, retour_prevu_le, rendu_le, en_retard, montant_estime_ht',
  contrats:
    'id, client_id, client, prestation, tous_les_mois, tous_les_km, prix_mensuel_ht, debut_le, fin_le, actif',
  contrats_vehicules:
    'contrat_id, vehicule_id, plaque, dernier_entretien_le, km_depuis, rdv_pris, entretien_a_faire',
  mails_recus: 'id, client_id, boite, recu_le, categorie, urgence, reponse_attendue, traite_le',
};

/** Description de l'outil requete_sql : règles d'écriture, structure et sens des colonnes. */
export const SQL_DESCRIPTION = `
Recherche libre dans la base : une requête SQL PostgreSQL en lecture seule que tu écris toi-même.
À utiliser quand la question croise plusieurs sujets (clients et échéances, devis et factures, temps et
argent), demande un classement, un comptage, un filtre ou une période qu'aucun autre outil ne donne.
Pour un chiffre officiel simple (CA du mois, trésorerie, impayés), garde l'outil dédié.

Règles :
- Une seule requête SELECT (ou WITH … SELECT). Sans point-virgule, guillemets doubles ni commentaires ;
  alias simples sans majuscule ni espace. 200 lignes au plus : agrège et trie dans la requête.
- Noms des personnes et entreprises : ilike '%nom%'. Plaques au format 'AB-123-CD'.
- Dates déjà au jour de Paris ; aujourd'hui = (now() at time zone 'Europe/Paris')::date.
- En cas d'erreur, lis le message, corrige la requête et relance. Un résultat vide inattendu se vérifie
  (nom mal dicté, statut, période) avant de répondre « aucun ».
- Attention aux doublons : joindre des lignes (ordres_lignes, factures_lignes, paiements) multiplie les
  totaux de l'autre table ; agrège d'abord dans un WITH. Un OR peut avoir plusieurs factures (factures_ordres).

Vues et colonnes :
${Object.entries(SQL_VIEWS).map(([name, columns]) => `- ${name}(${columns})`).join('\n')}

Sens et valeurs :
- chiffre_affaires : le seul endroit pour calculer un CA ou une marge (mêmes règles que l'appli : factures
  émises qui comptent, depuis la mise en service, avoirs en négatif). Une ligne par ligne de facture.
  main_oeuvre_ht inclut forfaits et déplacements ; pieces_ht inclut consommables et sous-traitance.
  activite : atelier, parking, location (véhicules), vente_vehicule, avoir. main_oeuvre_ht et pieces_ht ne
  comptent que l'atelier ; pour les autres activités, somme ca_ht.
- factures : pour les documents, paiements et restes dus. statut draft (brouillon) ou issued (émise) :
  filtre issued. En retard : reste_du_ttc > 0.01 et echeance passée. Ne calcule pas un CA avec.
- ordres.statut : assigned, in_progress, work_done, quote_pending, to_invoice, invoiced.
  ordres_lignes.etat : planned (à faire), done (fait) ; commande : to_order, ordered, received.
- devis.statut : draft, in_progress, sent, accepted, refused. Devis abandonné : abandonne_le renseigné, le
  statut reste celui d'avant. Ajoute abandonne_le is null pour compter les devis envoyés ou acceptés.
- type d'une ligne : labor, package (forfait), part (pièce), consumable, subcontract, travel (déplacement),
  text, rental, vehicle. categorie : pl, vul, remorque, tolerie. vehicules.type : pl, vul, remorque.
- rendez_vous.statut : requested, planned, converted, cancelled. locations.statut : reserved, active,
  returned, closed, cancelled ; genre : rental, loan (prêt). sous_traitance.statut : sent, returned.
- garanties.statut : to_return, sent, accepted, refused, refunded. conges.statut : requested, approved, rejected.
- paiements.moyen : bank_transfer, check, card, cash, direct_debit. Un montant négatif annule un paiement.
- temps_passes = temps pointé sur les OR (en_cours : chrono qui tourne) ; pointages = présence à la borne.
- clients et vehicules : archive = false, sauf si on parle des archivés. genre : pro ou individual.
- Salaires, permis de conduire et texte des mails ne sont pas lisibles ici.
`.trim();
