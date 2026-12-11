// Méthodes de travail de l'assistant, lues à la demande (outil methode) : la marche à suivre d'un
// travail en plusieurs étapes, sans alourdir les consignes de chaque question.

export const METHODS = {
  relance_impayes: [
    'RELANCE DES IMPAYÉS',
    '1. Lis factures_impayees (en retard seulement) et tresorerie (délai de paiement habituel).',
    '2. Regroupe par client, d’après sa facture la plus en retard : relance simple (jamais relancé, même',
    '   si la facture est ancienne), relance ferme (déjà relancé une fois), à appeler (relancé deux fois',
    '   ou plus). Un client qui paie d’habitude en retard mais toujours : ton simple.',
    '3. Écarte, en le disant : une facture relancée depuis moins de 7 jours, un reste dû de moins de',
    '   5 euros, un client au prélèvement ou en compte quinzaine dont l’échéance vient de passer.',
    '4. Annonce le plan : total en retard, combien de clients dans chaque groupe, les plus gros montants.',
    '5. Si la direction veut les mails : preparer_mail par client (un seul mail pour toutes ses factures,',
    '   leurs numéros dans « factures »). Relance simple : rappel courtois, facture peut-être oubliée.',
    '   Relance ferme : date limite précise (8 jours) et proposition d’un appel. Jamais de menace ni de',
    '   pénalité chiffrée. Les clients à appeler : donne le téléphone et ce qu’il faut dire, pas de mail.',
  ],
  analyse_client: [
    'ANALYSE D’UN CLIENT',
    '1. Dans le même tour : client (fiche), et requete_sql pour le CA hors taxes des 12 derniers mois et',
    '   des 12 mois d’avant (vue chiffre_affaires), le nombre d’OR, la part pièces et main-d’œuvre.',
    '2. Puis selon ce qui ressort : devis refusés ou sans réponse, délai moyen entre émission et dernier',
    '   paiement, échéances CT et hayon de ses véhicules, contrat d’entretien, retours SAV, garanties.',
    '3. Réponds dans cet ordre, une phrase par point : ce qu’il pèse (CA, rang, évolution), comment il',
    '   paie (retard, reste dû), ce qui change (baisse, véhicules qui ne viennent plus), ce qu’il y a à',
    '   faire (échéances, devis à relancer, remise à revoir). Finis par une seule action conseillée.',
    '4. Compare à périodes égales, jamais une année en cours à une année pleine. Moins de 3 factures sur',
    '   la période : dis que c’est trop peu pour conclure.',
  ],
  bilan_mois: [
    'BILAN DU MOIS',
    '1. Dans le même tour : chiffres_du_mois du mois demandé et du mois d’avant, evolution_mensuelle',
    '   (13 mois, pour le même mois de l’an dernier), performance_techniciens, factures_impayees.',
    '2. Mois en cours : dis « à ce jour » et compare au même nombre de jours du mois d’avant',
    '   (requete_sql), jamais à un mois complet.',
    '3. Cherche l’explication d’un écart de plus de 10 % avant de le donner : gros client absent, gros OR',
    '   isolé, moins de jours ouvrés, pièces ou main-d’œuvre.',
    '4. Réponds dans cet ordre : CA hors taxes et évolution, main-d’œuvre et pièces (marge), encaissé et',
    '   en retard, équipe (heures facturées et pointées), ce qui a bien marché, ce qui inquiète, une ou',
    '   deux choses à faire. À l’écrit, afficher_tableau si la direction veut tous les chiffres.',
  ],
} as const;

export type MethodName = keyof typeof METHODS;
export const METHOD_NAMES = Object.keys(METHODS) as [MethodName, ...MethodName[]];

/** Rappel mis en tête : la marche à suivre guide le travail, elle ne se raconte pas. */
const INTERNAL =
  'Consigne interne : applique-la sans la citer (ni étape, ni seuil, ni « d’après la marche à suivre », ni ce que tu n’as pas fait).';

export const methodText = (name: MethodName): string => [INTERNAL, '', ...METHODS[name]].join('\n');
