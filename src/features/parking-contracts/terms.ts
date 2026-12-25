// Contrat de location de places de parking : conditions générales, en deux versions (professionnel,
// particulier). Le texte est gardé avec chaque contrat à sa création : modifier ce fichier ne change
// que les prochains contrats, jamais un contrat déjà établi ou signé.
import type { TermsArticle } from '@/features/rentals/rental-terms';
import { formatEuro } from '@/lib/numbers';
import { NOTICE_DAYS } from './domain';

export interface ParkingTermsInput {
  individual: boolean;
  /** null : mois par mois, tacite reconduction. */
  duration_months: number | null;
  deposit: number;
  /** Coordonnées du bailleur, pour les notifications et la rétractation. */
  lessor: { legal_name: string; address: string; email: string | null };
  /** Médiateur de la consommation (Réglages › Atelier), particuliers seulement. */
  mediator: string;
}

export function parkingTerms(input: ParkingTermsInput): TermsArticle[] {
  const { individual, deposit, lessor } = input;
  const monthly = input.duration_months === null;
  const contact = [lessor.legal_name, lessor.address, lessor.email].filter(Boolean).join(', ');

  const articles: TermsArticle[] = [
    {
      title: 'Objet et documents du contrat',
      paragraphs: [
        'Le Bailleur donne en location au Locataire, qui accepte, le nombre d’emplacements de stationnement indiqué aux conditions particulières, situés à l’adresse qui y figure (les « Emplacements »).',
        'Le contrat est formé des conditions particulières, des présentes conditions générales et, le cas échéant, de ses avenants signés. En cas de contradiction, les conditions particulières l’emportent.',
      ],
    },
    {
      title: 'Régime juridique',
      paragraphs: [
        'Le contrat est un louage de choses soumis aux articles 1709 et suivants du Code civil. Il porte uniquement sur des emplacements de stationnement, sans local, et n’est l’accessoire d’aucun logement ni d’aucun local loué par le Bailleur au Locataire.',
        'En conséquence, il ne relève ni du statut des baux commerciaux (articles L. 145-1 et suivants du Code de commerce), ni de la loi n° 89-462 du 6 juillet 1989. Le Locataire s’interdit d’exploiter un fonds sur les Emplacements, d’y recevoir une clientèle ou d’y fixer une adresse.',
      ],
    },
    {
      title: 'Durée',
      paragraphs: monthly
        ? [
            'Le contrat prend effet à la date de début indiquée aux conditions particulières, pour une durée d’un (1) mois.',
            'À chaque échéance mensuelle, il est reconduit tacitement pour un (1) mois, aux mêmes conditions, tant qu’aucune des parties n’y met fin dans les conditions de l’article « Fin du contrat ».',
          ]
        : [
            `Le contrat est conclu pour une durée ferme de ${input.duration_months} mois à compter de la date de début indiquée aux conditions particulières.`,
            'Il prend fin de plein droit au terme prévu, sans congé ni formalité. Il n’est pas reconduit tacitement : le maintien d’un véhicule sur les Emplacements après le terme ne vaut ni renouvellement ni nouveau bail. Toute prolongation fait l’objet d’un écrit signé des deux parties.',
          ],
    },
    {
      title: 'Loyer, taxes et facturation',
      paragraphs: [
        'Le loyer mensuel est la somme des loyers des Emplacements figurant aux conditions particulières. Il est exprimé hors taxes et majoré de la TVA au taux en vigueur, la location d’emplacements de stationnement étant soumise à cette taxe.',
        'Le loyer est payable d’avance, par période d’un mois comptée à partir de la date de début. Le Bailleur adresse une facture au début de chaque période ; elle est payable au plus tard à l’échéance qu’elle indique, par les moyens de paiement qui y figurent.',
        individual
          ? 'Lorsque le contrat prend fin au cours d’une période, le loyer n’est dû que pour les jours écoulés. La somme payée d’avance pour les jours restants est remboursée au plus tard trente (30) jours après la fin du contrat.'
          : 'Toute période mensuelle commencée est due en entier, sauf si le contrat prend fin par la faute du Bailleur ou par force majeure.',
      ],
    },
    {
      title: 'Modification du loyer ou des Emplacements',
      paragraphs: [
        monthly
          ? 'Le Bailleur peut proposer un nouveau loyer pour les périodes à venir, par écrit et au moins un (1) mois avant sa date d’effet. Le nouveau loyer ne s’applique qu’avec l’accord écrit du Locataire. À défaut d’accord, chaque partie peut mettre fin au contrat dans les conditions prévues, sans frais.'
          : 'Le loyer est ferme pendant toute la durée du contrat.',
        'Tout changement du nombre d’Emplacements ou du loyer est constaté par un avenant signé des deux parties, qui précise sa date d’effet.',
      ],
    },
    {
      title: 'Retard de paiement',
      paragraphs: individual
        ? [
            'Toute somme impayée à l’échéance porte intérêt au taux légal à compter de la réception d’une mise en demeure de payer. Aucune autre pénalité ni aucun frais de recouvrement amiable n’est mis à la charge du Locataire.',
          ]
        : [
            'Toute somme impayée à l’échéance entraîne de plein droit, sans rappel préalable et dès le jour suivant, des pénalités de retard au taux appliqué par la Banque centrale européenne à son opération de refinancement la plus récente, majoré de dix (10) points de pourcentage.',
            'Elle entraîne également une indemnité forfaitaire pour frais de recouvrement de quarante euros (40 €) par facture (articles L. 441-10 et D. 441-5 du Code de commerce). Si les frais engagés sont supérieurs, le Bailleur peut demander une indemnisation complémentaire sur justificatifs. Aucun escompte n’est accordé pour paiement anticipé.',
          ],
    },
    {
      title: 'Dépôt de garantie',
      paragraphs:
        deposit > 0
          ? [
              `Le Locataire verse à la signature un dépôt de garantie de ${formatEuro(deposit)}, qui ne produit pas d’intérêts et ne dispense pas du paiement du loyer.`,
              'Il est restitué au plus tard un (1) mois après la fin du contrat et la libération des Emplacements, déduction faite des seules sommes restant dues et du coût justifié de la remise en état.',
            ]
          : ['Aucun dépôt de garantie n’est demandé.'],
    },
    {
      title: 'Mise à disposition et état des lieux',
      paragraphs: [
        'Le Bailleur met les Emplacements à disposition à la date de début, en état de servir au stationnement, et en assure l’usage paisible pendant toute la durée du contrat.',
        'Un état des lieux et, s’il y a lieu, la remise des moyens d’accès (badges, clés, codes) sont constatés par écrit ou par photographies datées à la demande de l’une des parties. Les moyens d’accès sont personnels ; leur perte est signalée sans délai et leur remplacement facturé à son coût réel.',
        'Si des travaux ou la sécurité du site l’exigent, le Bailleur peut déplacer temporairement un véhicule vers un emplacement équivalent du même site, après en avoir informé le Locataire. Si aucun emplacement équivalent n’est disponible, le loyer correspondant n’est pas dû pour la durée de l’indisponibilité.',
      ],
    },
    {
      title: 'Utilisation des Emplacements',
      paragraphs: [
        'Les Emplacements servent exclusivement au stationnement de véhicules en état de circuler, immatriculés et assurés. Le Locataire s’engage à :',
        '• rester dans les limites des Emplacements et laisser libres les voies de circulation, les accès et les issues de secours ;',
        '• respecter le Code de la route, la vitesse et les consignes de sécurité affichées sur le site ;',
        '• ne pas y entreposer de marchandises, déchets ou matériels, ni y stationner de véhicule transportant des matières dangereuses ou inflammables, hors carburant de son réservoir ;',
        '• ne pas y effectuer de réparation, vidange, lavage ou ravitaillement, ni y dormir ou y loger ;',
        '• signaler sans délai toute fuite, tout dommage ou incident, et supporter le coût du nettoyage ou de la dépollution dont il est responsable.',
      ],
    },
    {
      title: 'Sous-location et cession',
      paragraphs: [
        'Le Locataire ne peut ni céder le contrat, ni sous-louer ou prêter les Emplacements sans l’accord écrit et préalable du Bailleur.',
      ],
    },
    {
      title: 'Assurance',
      paragraphs: [
        'Le Locataire assure chaque véhicule stationné au moins pour sa responsabilité civile, pendant toute la durée du contrat, et en justifie à la demande du Bailleur. Il lui appartient d’assurer, s’il le souhaite, ses véhicules et leur contenu contre le vol, l’incendie et les dommages.',
        'Le Bailleur assure sa propre responsabilité civile.',
      ],
    },
    {
      title: 'Responsabilité',
      paragraphs: [
        'Le contrat porte sur la seule location d’Emplacements. Il ne comprend ni gardiennage, ni surveillance, ni dépôt des véhicules, de leur chargement ou de leur contenu : le Locataire en conserve la garde.',
        'Chaque partie répond des dommages causés par sa faute, son fait ou les personnes et véhicules dont elle a la charge. Aucune clause du contrat ne limite la responsabilité du Bailleur en cas de manquement à ses obligations, de faute ou de dommage corporel.',
      ],
    },
    {
      title: 'Fin du contrat',
      paragraphs: !monthly
        ? [
            'Le contrat prend fin au terme prévu. Avant ce terme, il ne peut y être mis fin que par accord écrit des deux parties, pour manquement grave de l’une d’elles ou pour un motif prévu par la loi.',
          ]
        : individual
          ? [
              'À compter de la première reconduction, le Locataire peut mettre fin au contrat à tout moment, sans motif ni frais. Avant celle-ci, sa demande prend effet à la fin du premier mois.',
              'Il peut le faire en ligne, gratuitement, depuis le lien de son contrat (bouton « Résilier le contrat »), par e-mail ou par courrier. Le Bailleur accuse réception de la demande et indique la date de fin.',
              'Le Bailleur peut s’opposer à la reconduction en prévenant le Locataire par écrit au moins un (1) mois avant une échéance mensuelle.',
            ]
          : [
              `Chaque partie peut s’opposer à la reconduction, sans motif ni indemnité, en prévenant l’autre par écrit (courrier ou e-mail avec accusé de réception) au moins ${NOTICE_DAYS} jours avant une échéance mensuelle. Le contrat prend alors fin à cette échéance ; prévenu plus tard, il prend fin à l’échéance suivante.`,
            ],
    },
    {
      title: 'Résiliation pour manquement',
      paragraphs: [
        `En cas de non-paiement du loyer à l’échéance, de défaut d’assurance, d’utilisation des Emplacements contraire au contrat ou de sous-location non autorisée, le contrat est résilié de plein droit ${
          individual ? 'un (1) mois' : 'quinze (15) jours'
        } après une mise en demeure restée sans effet, envoyée par lettre recommandée avec accusé de réception et rappelant la présente clause résolutoire.`,
        'Dans les mêmes conditions, le Locataire peut résilier le contrat si le Bailleur manque à son obligation de mettre les Emplacements à disposition ou d’en assurer l’usage paisible.',
      ],
    },
    {
      title: 'Restitution des Emplacements',
      paragraphs: [
        'À la fin du contrat, le Locataire retire ses véhicules, restitue les moyens d’accès et laisse les Emplacements libres et propres, sous réserve de l’usure normale.',
        'En cas de maintien d’un véhicule après la fin du contrat, une indemnité d’occupation est due pour chaque jour, égale au trentième du loyer mensuel de l’Emplacement occupé, jusqu’à sa libération. L’enlèvement d’un véhicule abandonné ne peut avoir lieu que par les voies prévues par la loi.',
      ],
    },
    {
      title: 'Force majeure',
      paragraphs: [
        'Aucune partie n’est responsable d’une inexécution due à un cas de force majeure au sens de l’article 1218 du Code civil. Le loyer n’est pas dû pour la période pendant laquelle les Emplacements sont inutilisables de ce fait.',
      ],
    },
    {
      title: 'Données personnelles',
      paragraphs: [
        'Le Bailleur traite les coordonnées du Locataire, l’immatriculation des véhicules et la signature pour conclure et exécuter le contrat, établir les factures et respecter ses obligations comptables. Ces données sont réservées à ses services et à ses prestataires techniques ; elles sont conservées pendant le contrat, puis pendant les durées légales de prescription et de conservation des pièces comptables.',
        `Le Locataire dispose des droits d’accès, de rectification, d’effacement, de limitation et d’opposition, qu’il exerce auprès de : ${contact}. Il peut saisir la CNIL (www.cnil.fr).`,
      ],
    },
    {
      title: 'Signature électronique et preuve',
      paragraphs: [
        'Les parties acceptent que le contrat soit établi et signé sous forme électronique (articles 1366 et 1367 du Code civil). Le Bailleur s’engage par l’envoi du contrat, le Locataire par sa signature en ligne.',
        'Le document signé, son empreinte numérique, le nom du signataire et la date de signature sont conservés par le Bailleur et font foi entre les parties, sauf preuve contraire. Le Locataire peut consulter et télécharger son exemplaire à tout moment depuis le lien qui lui est remis.',
      ],
    },
  ];

  if (individual) {
    articles.push(
      {
        title: 'Droit de rétractation',
        paragraphs: [
          'Lorsque le contrat est signé à distance ou hors établissement, le Locataire dispose de quatorze (14) jours à compter de la signature pour se rétracter, sans motif ni frais. Si ce délai expire un samedi, un dimanche ou un jour férié, il est prolongé jusqu’au premier jour ouvrable suivant.',
          `Il peut le faire en ligne depuis le lien de son contrat (bouton « Renoncer au contrat ici »), ou en adressant au Bailleur (${contact}) le formulaire ci-dessous ou toute autre déclaration dénuée d’ambiguïté. Le Bailleur accuse réception sans délai.`,
          'Les sommes versées sont remboursées au plus tard quatorze (14) jours après la demande, par le même moyen de paiement. Si le Locataire a demandé que la location commence avant la fin de ce délai, seuls les jours écoulés jusqu’à sa rétractation restent dus.',
          'Formulaire de rétractation (à compléter et renvoyer uniquement en cas de rétractation) :',
          `• À l’attention de ${contact} ;`,
          '• Je vous notifie ma rétractation du contrat de location de parking n° …………, signé le ………… ;',
          '• Nom et adresse du Locataire : ………………………………………… ;',
          '• Date et signature (en cas d’envoi sur papier) : …………………………',
        ],
      },
      {
        title: 'Réclamations et médiation',
        paragraphs: [
          `Le Locataire adresse toute réclamation à : ${contact}.`,
          input.mediator.trim()
            ? `À défaut de solution dans les deux (2) mois, il peut saisir gratuitement le médiateur de la consommation dont relève le Bailleur : ${input.mediator.trim()}.`
            : 'À défaut de solution, il peut recourir gratuitement à un médiateur de la consommation, dont le Bailleur lui communique les coordonnées.',
        ],
      },
    );
  }

  articles.push({
    title: 'Droit applicable et litiges',
    paragraphs: [
      'Le contrat est soumis au droit français. Si une clause est nulle ou réputée non écrite, les autres restent applicables.',
      individual
        ? 'À défaut d’accord amiable, le litige est porté devant la juridiction compétente selon les règles de droit commun. Le Locataire peut notamment saisir celle du lieu où il demeurait lors de la conclusion du contrat.'
        : 'Les parties recherchent une solution amiable avant toute action, sauf urgence. À défaut, si elles ont toutes deux contracté en qualité de commerçant, LE LITIGE EST PORTÉ DEVANT LA JURIDICTION COMPÉTENTE DU RESSORT DU SIÈGE DU BAILLEUR ; dans les autres cas, les règles légales de compétence s’appliquent.',
    ],
  });
  return articles;
}
