/**
 * Aide intégrée : reprise de l'ancienne appli, réécrite avec les écrans et
 * libellés de la nouvelle. Chaque sujet = un titre + des explications courtes.
 */
export interface HelpTopic {
  title: string;
  items: string[];
}

export const TECHNICIAN_TOPICS: HelpTopic[] = [
  {
    title: 'Démarrer un OR',
    items: [
      'Ouvre l’OR dans « Mes ordres de réparation » (triés par heure prévue). Les étiquettes « Nouveau » et « Modifié » signalent un OR qui vient de t’être assigné ou dont le programme a changé.',
      'Prends les photos obligatoires : face avant, côté gauche, côté droit, arrière, tableau de bord (pas de tableau de bord pour une remorque). Le kilométrage est facultatif et s’enregistre tout seul pendant la saisie.',
      'Appuie sur « Démarrer le badgeage » pour lancer le chrono. « Mettre en pause » l’arrête ; tu le relances avec le même bouton.',
    ],
  },
  {
    title: 'Fiche de contrôle',
    items: [
      'Choisis OK, 50 % ou HS pour chaque élément : la fiche est enregistrée automatiquement. Un élément HS ou à 50 % ajoute tout seul la ligne « Remplacement … » dans les travaux à prévoir, avec ton temps estimé à donner.',
      'Pneus : avant et arrière. Pour un camion à plus d’essieux ou une remorque, « Ajouter un essieu » (pas sur un utilitaire). Tape la taille en chiffres (31570225) : les barres et le point se mettent tout seuls.',
      'Photographie les étiquettes (contrôle hayon, extincteurs) avec le bouton appareil photo à côté de chacune. Quand l’étiquette du hayon est lue, le mois du prochain contrôle s’affiche entre parenthèses dans la fiche de contrôle de l’OR, côté bureau. Le bouton à côté de l’appareil photo importe l’étiquette du hayon, ou (dans « Échéances du véhicule ») le procès-verbal du contrôle technique, déjà reçus en photo ou en PDF : ils sont lus de la même façon, et un PDF s’ouvre depuis les photos de l’OR.',
      'Niveaux (lave-glace, liquide de refroidissement, huile) : en fin de fiche. « Niveau bon », ou l’appoint fait avec les litres ajoutés.',
      'Consommables (sous la fiche de contrôle) : « Ajouter un consommable », le produit puis la quantité (litres d’huile, nombre d’ampoules…). Produit absent de la liste : « Autre… ». Un stock vide ne bloque jamais.',
      'Dans « Échéances du véhicule », renseigne les dates du contrôle technique et du contrôle hayon lues sur le camion. La photo du contrôle technique est obligatoire pour terminer l’OR, sauf pour une remorque (facultative).',
      'Quand l’OR renouvelle une échéance (contrôle technique, contrôle hayon, antipollution, extincteurs), « À renouveler sur cet OR » s’affiche dans « Échéances du véhicule » : photographie la nouvelle étiquette (ou le procès-verbal), vérifie la date du prochain contrôle puis valide. L’échéance du véhicule et son historique sont mis à jour ; l’OR ne peut pas être terminé tant qu’une nouvelle étiquette manque.',
      'Remorque : pas de barres, de kit accessoires ni de contrôle technique obligatoire. La fiche se remplit par essieu (3 au départ, « Ajouter un essieu » ou « Retirer ») : disques, plaquettes et pneus de chacun. Un essieu laissé vide n’existe pas : il ne bloque pas la fiche complète et n’ajoute rien. Les forfaits sont les mêmes, nommés par essieu (« Disque et plaquette essieu 2 », « Dépose/repose roue (essieu 1) ») ; chaque essieu prend les forfaits de l’arrière d’un poids lourd. « Roues » : 2, ou 4 pour un essieu jumelé (forfaits des pneus par 4).',
    ],
  },
  {
    title: 'Travaux effectués / à prévoir',
    items: [
      '« Travaux effectués » : ce que tu as réellement fait. C’est ce qui sera facturé.',
      'La mission donnée par le bureau y est déjà (une tâche par ligne) : donne ton temps, ajoute ce que tu as fait en plus, retire ce qui n’a pas été fait.',
      '« Pièces / réparations à prévoir (devis) » : ce qu’il faudra faire plus tard. Cela sert au devis.',
      'Indique ton temps estimé pour chaque ligne : chaque temps part de « Estimation », à toi de choisir.',
    ],
  },
  {
    title: 'Terminer',
    items: [
      'Quand tout est fait, réponds à « Devis nécessaire ? » (OUI / NON) puis appuie sur « Travaux terminés ». L’OR est alors verrouillé et quitte ta liste ; tu le retrouves pendant 7 jours avec « Voir mes OR terminés ».',
      'Un oubli ? Demande à la direction de débloquer l’OR.',
    ],
  },
  {
    title: 'Pointage et congés',
    items: [
      'Chaque jour, pointe ton arrivée et ton départ sur la borne avec ton code PIN (la borne te prend en photo). Au départ (pause ou fin de journée), le chrono de ton OR en cours se met en pause tout seul : tu le relances au retour.',
      'Pour changer ton code PIN : « Changer mon code » sous le clavier de la borne, tape ton code actuel puis le nouveau deux fois. Code oublié : demande à la direction (Équipe).',
      'Pour un congé, ouvre l’onglet « Congés » en bas, puis « Demander un congé » : jours entiers, matin, après-midi ou quelques heures. La direction valide ou refuse.',
    ],
  },
];

export const OFFICE_TOPICS: HelpTopic[] = [
  {
    title: 'Créer un OR',
    items: [
      'Onglet « Ordres de réparation », puis « Nouvel OR » : immatriculation, client, travaux demandés, type de véhicule, technicien. Les plaques et les clients déjà connus sont proposés pendant la saisie.',
      'Chaque ligne des travaux demandés devient une tâche des travaux effectués du technicien, qui n’a plus qu’à donner son temps.',
      'Client pas encore en base : sa fiche s’affiche dans l’OR et se remplit entièrement (téléphone, e-mail, adresse…). Le client est créé avec l’OR, et son e-mail sert aux envois (signature, devis, facture).',
      'Tu peux laisser l’OR sans technicien (badge « Non assigné ») et l’assigner plus tard, depuis l’OR ou le planning. Les informations de l’OR s’enregistrent toutes seules.',
      'Pour un dépannage, choisis le type d’intervention « Dépannage » : déplacement, kilomètres et temps de trajet sont ajoutés à la facture.',
      'Dépannage extérieur : carte « Lieu d’intervention » de l’OR (à la création ou sur sa fiche), coche « Dépannage extérieur », tape l’adresse et choisis-la dans la liste, puis « Calculer le trajet » (distance et temps aller-retour, trafic compris ; modifiables). Le déplacement facturé suit la zone (Réglages › Atelier) : zone 1 moins de 10 km aller-retour 60 € HT, zone 2 jusqu’à 20 km 90 €, zone 3 jusqu’à 40 km 130 € ; au-delà, prix à saisir. Trajet plus long que celui de la zone (zone 1 : 30 min ; zone 2 : 1 h ; zone 3 : 1 h 30, 7 min de tolérance) : temps de trajet facturé, 1 h au moins puis à la minute. Le mécano voit le lieu et un lien « Itinéraire ».',
      'Fiche OR, carte « Intervention atelier » : le bureau ajoute une ligne aux travaux effectués ou à prévoir (avec son temps si besoin), modifie le texte d’une ligne (crayon) ou la supprime (corbeille), tant que l’OR n’est pas facturé.',
    ],
  },
  {
    title: 'Planning et rendez-vous',
    items: [
      'Vue Semaine ou Jour, une colonne par technicien. Clique dans une case vide pour y assigner un OR.',
      '« Nouveau rendez-vous » pour un véhicule attendu. À son arrivée, ouvre le rendez-vous puis « Créer l’OR ». La veille, envoie le rappel au client (la cloche te le rappelle).',
      'Un véhicule qui commence le soir et finit le lendemain matin : indique la date de fin en plus des heures (rendez-vous, OR, « Assigner un OR »). Le bloc va jusqu’en bas de la colonne du premier jour et reprend en haut de celle du jour de fin.',
      '« En direct » montre les véhicules actuellement à l’atelier et le badgeage en cours.',
      'Rappels et échéances automatiques (Réglages, onglet « Atelier », avec l’envoi depuis l’appli) : le client reçoit le rappel la veille de son rendez-vous, et 48 h avant un contrôle technique, hayon ou antipollution (ou quand l’entretien d’un contrat est à refaire) un e-mail avec un lien pour choisir un créneau. Sa demande arrive dans « Rendez-vous », « Demandes en ligne » : « Confirmer » lui envoie la confirmation par e-mail.',
      'Les absences sont en gris dans le planning ; une absence de quelques heures (matin, après-midi, rendez-vous) apparaît sur sa plage horaire.',
      'Accueil, « Charge de travail atelier » : heures déclarées sur les OR, heures disponibles, présence badgée à la borne et l’écart (heures de présence sans temps déclaré sur un OR). Clique sur un technicien pour voir d’où viennent ses heures. Le samedi est un jour travaillé (ses heures se règlent dans « Réglages », onglet « Atelier », 0 h s’il est fermé) ; le dimanche, l’atelier est fermé.',
    ],
  },
  {
    title: 'Mon agenda',
    items: [
      'Menu « Mon agenda », sous « Mails reçus » : ton calendrier personnel, comme Outlook. Personne d’autre ne voit tes rendez-vous, direction comprise.',
      'Vues Jour, Semaine ou Mois ; le petit calendrier à gauche change de jour et liste ses rendez-vous. Clique dans une case vide de la grille pour poser un rendez-vous à cette heure, ou sur un rendez-vous pour le modifier ou le supprimer.',
      '« Journée entière » pour un jour ou plusieurs (salon, congé, déplacement) : il s’affiche en haut de la grille.',
    ],
  },
  {
    title: 'Mes congés (réception)',
    items: [
      'Menu « Mes congés », puis « Demander un congé » : jours entiers, matin, après-midi ou quelques heures. La direction valide ou refuse, et tu peux annuler tant qu’elle n’a pas répondu.',
    ],
  },
  {
    title: 'Devis',
    items: [
      'Sur l’OR, « Préparer le devis » reprend les travaux à prévoir, calcule la main d’œuvre au taux horaire et applique les forfaits. Ajoute pièces, main d’œuvre, texte et remises.',
      '« Envoyer au client (lien à signer) » prépare un lien : le client consulte et signe en ligne, le devis passe seul en « Accepté ».',
      'Devis accepté (en ligne, sur la borne ou au bureau) : l’OR d’origine passe « Facture à faire » ; « Créer l’OR avec les travaux acceptés » et choisis le technicien.',
      'Ordre des lignes : attrape la poignée à gauche d’une ligne et fais-la glisser plus haut ou plus bas (au clavier : Espace sur la poignée, flèches, Espace). Sur un devis, la ligne reste dans sa partie (travaux effectués ou à prévoir) ; le PDF suit le nouvel ordre. Devis accepté : ordre figé.',
      'Devis qui n’ira pas plus loin, même accepté : « Abandonner le devis », avec une raison obligatoire. Rien n’est effacé (lignes, numéro, signature du client) ; il se retrouve dans la liste avec le filtre « Abandonnés » et sa raison. La direction peut le rétablir. Seul un brouillon sans numéro se supprime.',
      'Forfaits des pneus (devis et facture seulement) : sur la fiche OR, affichés avec leur quantité et leur prix unitaire (« 2 × 18,00 € HT »), leur temps de barème ne compte pas.',
      'Devis avec le contrôle du hayon : dès qu’il est envoyé (ou accepté au bureau), l’échéance du hayon du véhicule passe à 6 mois plus tard, le rappel ne part donc pas. Sur la fiche véhicule, « Renouvelé (+6 mois) » fait de même à la main.',
      'Devis envoyé resté sans réponse : le dernier jour travaillé du mois (samedi compris) à 8 h, la réception et la direction sont prévenues, et l’OR d’origine passe « Facture à faire » pour facturer le travail déjà fait. Le devis reste signable par le client.',
      'Travaux déjà faits avant le devis (diagnostic, contrôle) : dès que le devis est accepté, choisis pour chaque ligne « Facturer » (facture séparée émise tout de suite, prix modifiable) ou « Offrir » (visible sur la facture avec 100 % de remise). Un bandeau orange reste sur l’OR tant que ce n’est pas fait.',
    ],
  },
  {
    title: 'Facturer',
    items: [
      'Sur l’OR, « Facturer » prépare un brouillon avec les travaux effectués, les pièces, les consommables, la sous-traitance et le déplacement. Vérifie, ajuste, puis « Émettre la facture ».',
      'Une facture ne s’émet pas tant qu’une de ses pièces est « À commander » ou « Commandée » : le brouillon liste ces pièces. Passe-les en « Reçue » sur l’OR, puis émets la facture.',
      '« Aperçu pro forma » produit une facture pro forma sans numéro (quantités de main d’œuvre sans l’unité « h »).',
      'Facture en brouillon : les lignes se déplacent comme sur un devis (poignée à gauche, glisser plus haut ou plus bas).',
      'Une facture émise ne se modifie plus : pour la corriger, « Générer un avoir », puis une nouvelle facture si besoin.',
      'Sur la facture : « Enregistrer un paiement » (même partiel), « Envoyer au client » pour le lien en ligne, « Relancer » quand elle est en retard.',
      'Devis ou facture en brouillon, bouton « Divers » : ajoute en un clic une ligne toute prête (fournitures et recyclage, carburant…). Les lignes Divers d’un devis accepté passent sur la facture.',
      'Moyens de paiement : virement, chèque, carte bancaire, espèces, prélèvement (la LCR / traite n’est plus proposée ; les anciens paiements en LCR restent affichés).',
      'RIB : saisis l’IBAN et le BIC dans Réglages › Entreprise ; ils s’impriment sur chaque facture (PDF et facture en ligne) pour le règlement par virement.',
      'Type de compte du client (fiche client) : comptant (échéance le jour de la facture), prélèvement le 5 ou le 15 (échéance le 5 ou le 15 du mois suivant la facture), règlement à quinzaine (facture du 1er au 15 réglée le 15, après le 15 réglée le 1er du mois suivant). L’échéance se calcule à l’émission de la facture et reste modifiable.',
      'Paiement en plusieurs fois : enregistre chaque paiement à part (50 € en carte, puis 20 € en espèces…) avec son mode et sa date ; la facture garde qui l’a saisi et à quelle heure, et reste dans « Partiel » de la liste des factures jusqu’au dernier euro. Le mode proposé suit le type de compte du client (comptant ou prélèvement, sur sa fiche).',
      'Un virement pour plusieurs factures, ou qui ne tombe pas juste : sur la fiche du client, « Encaisser » dans la carte des impayés. Saisis le montant reçu à la banque : les factures les plus anciennes sont cochées et réglées d’abord, les cases et les montants se modifient. Tout le montant doit être réparti. La carte « Règlements reçus » liste ensuite chaque virement avec ses factures ; la direction peut l’annuler, sur toutes ses factures à la fois.',
      'Erreur sur un paiement (montant, mode, date) : la direction l’annule avec la flèche de la ligne, après confirmation, avec un motif facultatif, puis enregistre le bon paiement. Un paiement ne s’efface jamais (loi anti-fraude à la TVA) : une ligne d’annulation du même montant en négatif, datée du jour, s’ajoute sous lui et il passe « Annulé ». Le reste dû, l’état de la facture et les exports comptables se recalculent. L’historique des règlements garde chaque saisie et chaque annulation (montant, date, personne, motif) ; personne ne peut le modifier.',
      '« Relancer les retards » (liste des factures) : un mail par client avec toutes ses factures en retard et leurs liens, envoyé depuis l’adresse de facturation (ou ouvert dans ta messagerie si l’envoi par l’appli est coupé) ; chaque facture garde la relance.',
      '« Modifier l’échéance » sur une facture émise déplace sa date d’échéance (jamais avant l’émission) : l’ancienne date et la nouvelle restent affichées sur la facture.',
      'Direction, « Ne pas compter dans les stats » (carte « Statistiques » de la facture, brouillon ou émise) : la facture sort du CA, de la main d’œuvre, des marges, de la rentabilité et de la performance (facture de formation par exemple). Elle reste due par le client et dans l’export comptable ; « Remettre dans les stats » annule. Dans la liste, le filtre « Hors stats » les retrouve.',
      'Plusieurs OR d’un même client ? Fiche client, puis « Facture groupée ».',
      'Direction, liste des factures, « Facture sans véhicule » : pour facturer juste une pièce, de l’huile ou du carburant, sans OR ni immatriculation. Choisis le client (ou « Nouveau client »), puis ajoute les lignes au brouillon.',
      'Facture sans TVA : sur le brouillon, carte « TVA », coche « Sans TVA » (toutes les lignes à 0 %, mention d’exonération modifiable). Client étranger : saisis son n° de TVA sur sa fiche et « Vérifier » (Union européenne : vérifié auprès de VIES ; hors Union : format contrôlé) ; ses factures partent alors sans TVA d’office, avec son n° et la mention (réglables dans Réglages › Facturation).',
      'Direction, carte « Salariés des lignes » de la facture : le salarié de chaque ligne (repris de l’OR : le technicien qui a fait la tâche) se change dans la liste de tous les employés, même sur une facture émise ; chaque changement est gardé. Interne : il n’apparaît ni sur le PDF, ni sur la facture du client.',
      'OR passé d’un technicien à l’autre : le badgeage en cours de l’ancien s’arrête ; chaque tâche garde le technicien qui a saisi son temps, et la charge de travail compte les heures de chacun.',
      'Fiche client, carte Factures, « Extrait de compte » : relevé des factures émises sur la période choisie (date, n° de facture, immatriculation, marque, modèle, HT, TVA, TTC, réglé, reste dû, état). Coche les états voulus (impayées, partielles, payées, avoirs) : les totaux suivent ; clique sur un titre de colonne pour trier.',
      'Depuis l’extrait : « PDF de l’extrait », « Factures en un PDF » (l’extrait puis chaque facture du tableau à la suite, pour un client qui doit plusieurs factures) ou « Factures en ZIP » (un PDF par facture).',
      'Direction, liste des factures, « Exporter » : factures émises sur une période (date de facture), pour un client ou tous, avec les états voulus (impayées, partielles, payées), en CSV pour la comptabilité, en un seul PDF ou en ZIP (un PDF par facture).',
    ],
  },
  {
    title: 'Informer le client',
    items: [
      'Sur l’OR, carte « Informer le client » : « Véhicule pris en charge », « Devis disponible », « Véhicule prêt ». Le bouton en vert est celui conseillé ; une coche indique un message déjà envoyé.',
      'L’appli prépare le message ; il part par ta messagerie (e-mail) ou ton téléphone (SMS). Chaque envoi est noté dans l’historique de l’OR.',
      'Fiche client : « Espace client en ligne » envoie au client un lien permanent vers ses véhicules, devis et factures. « Changer le lien » désactive l’ancien, et les liens de factures et de devis déjà envoyés.',
      'Clients › Échéances : « Relancer les échéances » rédige un mail par client pour tous ses véhicules au contrôle dépassé ou dans les 30 jours. Un véhicule relancé (par ce bouton, par l’Agent Direction ou par le rappel automatique) ne se relance plus pendant 3 mois : « Relancé le … » s’affiche sur sa ligne.',
      'Renseigne une fois l’e-mail, le téléphone, l’adresse et le SIRET du client : ils sont repris partout.',
      'Client étranger (entreprise hors de France, sans SIRET) : coche « Client étranger » sous le SIRET, choisis le pays et, si tu l’as, son n° d’entreprise. Il est imprimé sur les devis et factures à la place du SIRET.',
      'Réception : « Agent Direction » (en haut du menu) répond aux questions sur l’atelier (OR, rendez-vous, devis, factures, clients, échéances, locations), en lecture seule. La seule chose qu’il prépare pour toi : des mails, un seul (« relance Martin pour ses factures en retard ») ou un par client (« écris à chaque client dont le contrôle technique arrive à échéance »). Tu les relis un par un, tu les modifies, puis « Envoyer » ou « Ne pas envoyer ». « Mails reçus » (sous « Agent Direction ») : les mails des boîtes de l’atelier triés par l’agent ; ouvre-les, coche-les traités, relis la réponse préparée puis envoie-la ou remets-la à plus tard. Chiffre d’affaires, trésorerie, équipe, stock et réglages restent à la direction.',
    ],
  },
  {
    title: 'Pièces, garanties, sous-traitance',
    items: [
      'Pièces de l’OR : suis leur commande (À commander, Commandée, Reçue). « Attente pièces » s’affiche tant qu’elles ne sont pas reçues.',
      'Une pièce s’ajoute avec les mêmes champs sur un OR, un devis ou une facture : désignation (avec les pièces de la base proposées), référence véhicule, réf. fabricant, réf. constructeur, marque, fournisseur, prix d’achat, frais de port, prix de vente ou marge, quantité. Sur l’OR, en plus, le suivi de commande.',
      '« Retour » sur une pièce pour déclarer une garantie ou un retour fournisseur ; suivi dans l’onglet « Garanties ».',
      '« Confier un travail à un prestataire » (sous-traitance) : il est refacturé avec ta marge.',
    ],
  },
  {
    title: 'Rechercher',
    items: [
      '« Rechercher » en haut de l’écran (ou Ctrl + K) : immatriculation, client, n° d’OR, de devis ou de facture. Entrée ouvre le premier résultat.',
      'Fiche archivée par la direction (client ou véhicule) : hors des listes et de la recherche, son historique reste ; elle revient d’elle-même au prochain OR. Direction : « Archiver » sur la fiche, « Restaurer » sur la fiche ou dans Réglages › Archives ; « Supprimer » seulement pour une fiche sans OR, devis ni facture.',
      'Véhicule racheté par un autre client : « Transférer à un autre client » sur la fiche véhicule. Il passe chez le nouveau propriétaire, l’historique reste entier sur la fiche (propriétaires successifs, client de chaque passage) ; les OR, devis et factures déjà faits restent à l’ancien, qui le retrouve dans « Véhicules cédés » de sa fiche. Le véhicule sort de son contrat d’entretien.',
    ],
  },
];

export const ACCOUNTANT_TOPICS: HelpTopic[] = [
  {
    title: 'Ton accès comptable',
    items: [
      '« Facturation » : tu crées, modifies, émets et envoies les devis et les factures, et tu exportes pour la comptabilité. Paiements, avoirs et relances se consultent ; le bureau les saisit. Les OR et les fiches clients restent au bureau.',
      '« Pilotage » : statistiques, trésorerie et rentabilité, en lecture. Le rapport mensuel se télécharge depuis ces écrans.',
      '« Équipe » : pointages, congés et relevé d’heures, en lecture. Le relevé s’exporte pour la paie ; les corrections et la validation des congés restent à la direction.',
      'Pour toi : menu « Mes congés », puis « Demander un congé » : jours entiers, matin, après-midi ou quelques heures. La direction valide ou refuse, et tu peux annuler tant qu’elle n’a pas répondu.',
      'Tu badges à la borne avec ton code PIN, comme l’atelier. La direction le définit dans « Équipe ».',
    ],
  },
];

export const DIRECTION_TOPICS: HelpTopic[] = [
  {
    title: 'Équipe',
    items: [
      '« Équipe » : ajoute les techniciens et les comptes, définis le code PIN de pointage, exclus un technicien du planning si besoin.',
      '« Pointages » : présences du jour avec photos, corrections, validation des congés, relevé d’heures mensuel pour la paie. La direction est prévenue de chaque badgeage, des retards, de qui n’est pas encore arrivé (toutes les fiches actives, même sans code PIN), des pauses dépassées et de qui n’a pas badgé son départ 15 minutes après la fermeture (avec le chrono d’OR resté en cours).',
      'Salaire d’un employé : « Équipe », menu du compte, « Modifier », bloc « Salaire » (coût par mois charges comprises, et sa date d’effet). Sa marge (CA net − salaire) s’affiche dans « Pilotage », onglet « Performance ». La direction seule voit les salaires.',
      '« Pilotage », onglet « Performance » : note sur 100 par technicien (rendement, occupation, CA, précision des estimations).',
    ],
  },
  {
    title: 'Réglages importants',
    items: [
      '« Stock », onglet « Forfaits » : donne à chaque forfait sa catégorie (PL, VUL…) et des mots-clés précis, par exemple « disque avant, plaquette avant ».',
      'Un forfait peut aussi être déclenché par n’importe quelle case de la fiche de contrôle (usure, pneus, contrôles, voyants), sauf les niveaux. Disques à refaire : le forfait des disques remplace celui des plaquettes du même essieu.',
      'Pneus à 50 % ou HS : le technicien a la ligne « Remplacement Pneus avant / arrière / essieu N » ; le devis et la facture reprennent à la place une ligne par prestation (dépose/repose roue, dépose/repose pneumatique, recyclage) au prix unitaire, en quantité 2 à l’avant et pour chaque essieu ajouté, 4 à l’arrière ; poids lourd, pneus avant : équilibrage en quantité 2 en plus. La ligne « Remplacement Pneus » n’y figure pas. Barème : 30 min à l’avant, 1 h à l’arrière d’un poids lourd, 30 min à l’arrière d’un utilitaire. Prix unitaires, libellés, temps de barème et « Devis et facture seulement » se changent dans « Stock », onglet « Forfaits ».',
      '« Stock », onglet « Consommables » : produits en vrac, prix et stock ; une alerte signale un stock sous le seuil. La liste proposée aux mécanos sur leurs OR (fluides, ampoules et divers) se règle dans « Réglages », onglet « Consommables » ; ce qu’ils notent baisse le stock et se facture avec l’OR.',
      '« Pneumatiques », dans le menu (au même niveau que « Stock ») : le stock se compte par taille et profil (avant, arrière, remorque, multi-positions ; toutes positions pour un utilitaire), quelle que soit la marque. « Entrée de pneus » ajoute un arrivage (taper 31580225 suffit pour la taille, les indices de charge et de vitesse sont facultatifs) ; même marque, modèle et état qu’un pneu existant : sa quantité et ses prix sont mis à jour. Le seuil mini se change sur chaque ligne : en dessous, la ligne passe « À commander » (ou « Rupture ») et la direction et la réception reçoivent une alerte. Les pneus au devis ou sur un OR sont réservés ; ils sortent du stock quand la facture est émise. La fiche d’un pneu garde ses mouvements ; « Sortie / correction » demande toujours un motif. « Demander un chiffrage » reprend les tailles sous le seuil avec la quantité qui manque (modifiable) et prépare un mail sans marque pour un ou plusieurs fournisseurs (un envoi chacun) ; les e-mails des fournisseurs se règlent dans « Fournisseurs ». Sur un devis ou une facture, « Pneus du stock » propose les pneus de la taille relevée sur la fiche de contrôle (le profil de la position d’abord, puis les multi-positions) : la ligne ajoutée réserve les pneus.',
      'Borne de pointage et écran atelier (télé) : choisis d’abord le code de sortie dans « Pointages ». Sur la borne, la roue ⚙ et ce code permettent de quitter ou de passer en écran télé. Le code de sortie se change dans « Pointages » (« Changer le code ») ; les techniciens changent eux-mêmes leur code PIN sur la borne.',
      'Sauvegarde : automatique chaque nuit, chiffrée chez l’hébergeur (30 jours de copies de la base, photos et PDF gardés). Rien à faire dans l’appli.',
      'Réglages, onglet « Conformité fiscale » (loi anti-fraude à la TVA) : chaque facture émise, avoir et paiement entre dans un journal chaîné ; « Vérifier le journal » contrôle que rien n’a été modifié. Une archive figée (JSON, avec son empreinte) est créée le 1er de chaque mois pour le mois précédent ; « Archiver la période » en crée une pour l’exercice. Télécharge chaque archive et sa notice sur un support externe.',
      'Réglages, onglet « Lignes « Divers » » : ajoute les lignes proposées par le bouton « Divers » des devis et des factures (carburant, câblage électrique…), avec leur prix ou un prix à saisir sur le document. Glisse une ligne pour changer l’ordre, décoche « Proposée » pour la cacher.',
      'Réglages, onglet « Taux horaires » : modifie le prix et les libellés des taux, ajoute tes propres types de main d’œuvre (électricité, diagnostic…) avec leur prix, ou supprime-les (corbeille). Les quatre taux de base (PL, VUL, remorque, tôlerie) restent. À l’ajout de main d’œuvre sur un devis ou une facture, tous sont proposés.',
    ],
  },
  {
    title: 'Pilotage',
    items: [
      'Statistiques : chiffre d’affaires du jour, de la semaine, du mois ou de l’année, comparé à la période précédente ; les flèches remontent dans le temps (hier, semaine dernière, année dernière…). Le CA est réparti en quatre types : atelier, parking (contrats et frais de stationnement), location et vente de véhicule ; les mêmes colonnes sont dans la Rentabilité.',
      'Trésorerie (encaissé, à encaisser, retards, habitudes de paiement), Rentabilité par client et véhicule, Performance des techniciens.',
      '« Rapport mensuel » : le PDF du mois (chiffres clés, meilleurs clients, techniciens, factures à relancer, échéances).',
      '« Agent Direction » (en haut du menu) : appuie sur le micro et pose ta question (« combien on a facturé ce mois-ci ? », « qui nous doit de l’argent ? ») ; la réponse s’affiche et se lit à voix haute. À l’ouverture, un « Point du jour » résume ce qui demande ton attention (retards de paiement, pièces à commander, contrôles dépassés, OR et rendez-vous du jour) : il est fait une fois par jour, le bouton d’actualisation le refait avec les données du moment. « Mails reçus » (sous « Agent Direction » dans le menu, ou depuis l’agent) liste les copies des mails des boîtes de l’atelier, triées par l’agent (urgents d’abord, demandes de devis, réponses attendues) : ouvre un mail pour le lire, coche-le quand il est traité. Pour les mails qui attendent une réponse, l’agent prépare la réponse : le point du jour résume le mail, lit la réponse et te demande « Je l’envoie ? » (Envoyer, Modifier ou Plus tard, au clic ou à la voix). Un envoi décidé s’annule pendant 5 secondes. Il lit les chiffres et ne modifie rien de lui-même : il prépare, tu valides. Il peut préparer un rendez-vous (pris, déplacé ou annulé), un travail à ajouter sur un OR, un technicien à assigner, la date prévue d’un OR, un OR terminé à passer « Facture à faire », un brouillon de facture (jamais émis par lui) ou la nouvelle date d’un contrôle technique ou hayon : tout s’affiche sous sa réponse ; « Valider » (ou « vas-y » à la voix) le fait au bout de 5 secondes, « Annuler » l’arrête. Une liste demandée (« sors-moi les véhicules dont le contrôle technique arrive à échéance ») s’affiche en tableau, à copier dans un tableur ou à télécharger (CSV). Il écrit aussi des mails : un seul (« relance Martin pour ses factures en retard ») ou un par client (« écris à chaque entreprise concernée ») ; les mails s’affichent un par un, tu modifies le destinataire, l’objet ou le texte, puis « Envoyer » ou « Ne pas envoyer ». Rien ne part avant « Envoyer » ; un mail préparé reste valable 24 heures, et une relance est notée sur chaque facture. Pour annoncer quelque chose à tous les clients ou à une partie (« envoie à tous mes clients qu’on vend la machine de parallélisme », « aux clients qui ont des remorques »), il prépare un mail groupé : un seul texte, la liste des destinataires à décocher si besoin, puis « Envoyer » ; chaque client reçoit son propre mail (jamais les autres en copie), 300 par jour au plus. À activer dans « Réglages », onglet « Atelier », où un mémo permet aussi de lui expliquer vos habitudes (rôles, surnoms de clients).',
      'Mails reçus : quand un client confirme par mail un contrôle technique ou un contrôle hayon renouvelé, avec la plaque et la nouvelle échéance, le mail porte « Échéance à mettre à jour ». Ouvre-le : les dates proposées (cohérentes : véhicule du client, date à venir et plus tardive que celle de la fiche) se valident par « Mettre à jour » ou s’écartent par « Ignorer ».',
      'La cloche regroupe les alertes : devis acceptés, factures en retard, OR en retard, congés à valider, stock bas, entretiens à planifier.',
    ],
  },
];

export interface HelpQuestion {
  question: string;
  answer: string;
}

export const FAQ: HelpQuestion[] = [
  {
    question: 'Un forfait n’est pas détecté automatiquement',
    answer:
      'Dans « Stock », onglet « Forfaits », vérifie que la catégorie correspond au type du véhicule de l’OR et que tous les mots d’un mot-clé figurent dans le texte du technicien.',
  },
  {
    question: 'Le mail ne part pas de l’adresse de l’atelier',
    answer:
      'L’appli prépare le message, c’est ta messagerie qui l’envoie. Sur le poste du bureau, mets l’adresse de l’atelier comme compte par défaut (Outlook ou Mail), ou utilise « Ouvrir dans Gmail » : il s’ouvre sur le compte de l’atelier.',
  },
  {
    question: 'Quelles notifications je reçois sur mon téléphone ?',
    answer:
      'Bureau : chaque alerte de la cloche qui demande une action (devis accepté ou refusé, devis sans réponse en fin de mois, travaux avant devis, OR en retard, factures en retard, stock bas, demande de rendez-vous, borne bloquée…). La nuit (21 h - 7 h), elles attendent 7 h, sauf la réponse d’un client à un devis. Direction : toutes ses alertes de la cloche (signature reçue, location reconduite, badge pendant une absence, sous-traitance en retard compris), les demandes de congé, et l’atelier en direct : OR commencé, mis en pause, repris, travaux terminés. Jamais pour sa propre action. Technicien : OR confié, modifié ou rouvert, et réponse à sa demande de congé.',
  },
  {
    question: 'Je ne reçois pas les notifications',
    answer:
      'Sur chaque téléphone, touche « Activer les notifications » dans le bandeau en haut de l’écran et accepte. Sur iPhone, installe d’abord l’appli (Partager, puis « Sur l’écran d’accueil ») et ouvre-la depuis l’icône. Si tu les as refusées, réautorise-les dans les réglages du navigateur. Se déconnecter coupe les notifications sur cet appareil.',
  },
  {
    question: 'Plus de réseau à l’atelier',
    answer:
      'Un bandeau orange « Hors connexion » s’affiche en bas. Les écrans déjà ouverts restent consultables et tes modifications (lignes, fiche de contrôle, kilométrage…) partent toutes seules au retour du réseau : garde l’appli ouverte. Le badgeage et le pointage à la borne ont besoin du réseau (l’heure est celle du serveur).',
  },
  {
    question: 'L’appli n’affiche pas la dernière version',
    answer: 'Ferme l’appli et rouvre-la. Si besoin, recharge la page une deuxième fois.',
  },
  {
    question: 'Je me suis trompé sur une facture',
    answer:
      'Une facture émise ne peut pas être modifiée. Ouvre-la, « Générer un avoir », puis refais une facture si nécessaire.',
  },
  {
    question: 'Un technicien a terminé trop tôt',
    answer: 'Sur l’OR, la direction peut « Débloquer pour le technicien » : il le retrouve dans sa liste.',
  },
];
