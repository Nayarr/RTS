import type { RepairOrderOverview, RoLine } from '@/features/repair-orders/api';
import { formatDate, OPEN_STATUSES } from '@/features/repair-orders/constants';
import {
  inspectionMissingPoints,
  trailerAxles,
  usesTrailerAxles,
  type InspectionData,
} from '@/features/repair-orders/inspection';
import { todayIso } from '@/features/repair-orders/schemas';
import { monthEnd, monthLabel } from '@/lib/month';

/** Estimations proposées au technicien (comme l'ancienne appli, plus 0,5 h) ; « 12h+ » = au moins 12 h. */
export const TIME_OPTIONS = [
  // Par demi-heure de 0,5 h à 12 h (plus de « 0 h » : un temps vide reste vide).
  ...Array.from({ length: 24 }, (_, index) => `${(index + 1) / 2}h`),
  '12h+',
];

/** Extincteur ou étiquettes angles morts : 0,3 h proposé en plus. */
export const EXTINGUISHER_TIME = '0.3h';
export const isExtinguisherLine = (description: string) => /extincteur|angles?\s+morts?/i.test(description);

/** Valeur du sélecteur ↔ colonnes estimated_hours / estimate_is_minimum. */
export function timeOptionValue(hours: number | null, isMinimum: boolean): string {
  if (hours === null) return '';
  if (isMinimum) return `${hours}h+`;
  return `${hours}h`;
}

export function parseTimeOption(value: string): {
  estimated_hours: number | null;
  estimate_is_minimum: boolean;
} {
  const match = /^(\d+(?:[.,]\d+)?)h(\+?)$/.exec(value);
  if (!match?.[1]) return { estimated_hours: null, estimate_is_minimum: false };
  return { estimated_hours: Number(match[1].replace(',', '.')), estimate_is_minimum: match[2] === '+' };
}

const optionHours = (option: string) => parseTimeOption(option).estimated_hours ?? 0;

/**
 * Options du sélecteur, en gardant à sa place une valeur existante hors liste (ex. 1,25 h saisie
 * au bureau). `extinguisher` : 0,3 h proposé en tête.
 */
export function timeOptionsFor(current: string, extinguisher = false): string[] {
  const base = extinguisher ? [EXTINGUISHER_TIME, ...TIME_OPTIONS] : TIME_OPTIONS;
  if (!current || base.includes(current)) return [...base];
  const index = base.findIndex((option) => optionHours(option) > optionHours(current));
  const at = index === -1 ? base.length - 1 : index;
  return [...base.slice(0, at), current, ...base.slice(at)];
}

/** Libellé affiché d'une option : « 0,5 h », « 12 h et plus ». */
export const timeOptionLabel = (option: string) =>
  option.endsWith('+') ? `${option.slice(0, -2)} h et plus` : `${option.slice(0, -1).replace('.', ',')} h`;

// ---------------------------------------------------------------- Clôture de l'OR

/** Photo du contrôle technique (procès-verbal ou vignette), prise depuis les échéances du véhicule. */
export const CT_PHOTO_LABEL = 'Contrôle technique';

/** Photo du contrôle technique prise : celle des échéances, ou celle du nouveau contrôle (renouvellement). */
export const hasCtPhoto = (photoLabels: string[]) =>
  photoLabels.includes(CT_PHOTO_LABEL) || photoLabels.includes('Nouveau contrôle technique');

/** Photo du contrôle technique exigée pour terminer l'OR : facultative pour une remorque. */
export const ctPhotoRequired = (vehicleType: 'pl' | 'vul' | 'remorque') => vehicleType !== 'remorque';

/** VIN mis en forme : majuscules, sans espaces ni tirets. */
export const normalizeVin = (value: string) => value.replace(/[\s-]/g, '').toUpperCase();

/** VIN valide : 17 caractères sans I, O ni Q (ISO 3779). */
export const isVin = (value: string) => /^[A-HJ-NPR-Z0-9]{17}$/.test(value);

/**
 * Taille de pneu mise en forme pendant la saisie : « 31570225 » → « 315/70/22.5 » (barres et point
 * posés tout seuls ; jante à 2 chiffres gardée telle quelle, ex. « 205/55/16 »).
 */
export function formatTireSize(value: string) {
  const digits = value.replace(/\D/g, '');
  const rim = digits.slice(5, 8);
  return [digits.slice(0, 3), digits.slice(3, 5), rim.length === 3 ? `${rim.slice(0, 2)}.${rim[2]}` : rim]
    .filter(Boolean)
    .join('/');
}

/** Photo exigée quand l'étiquette du contrôle hayon est HS (même libellé que le bouton photo). */
export const TAILGATE_PHOTO_LABEL = 'Étiquette contrôle hayon';

// ---------------------------------------------------------------- Renouvellement d'échéance

/** Échéance renouvelée sur l'OR : la nouvelle étiquette doit être photographiée. */
export type RenewalKind = 'ct' | 'tailgate' | 'antipollution' | 'extinguisher';

export const RENEWAL_KINDS: RenewalKind[] = ['ct', 'tailgate', 'antipollution', 'extinguisher'];

export const RENEWAL_LABELS: Record<RenewalKind, string> = {
  ct: 'Contrôle technique',
  tailgate: 'Contrôle hayon',
  antipollution: 'Contrôle antipollution',
  extinguisher: 'Contrôle des extincteurs',
};

/** Libellé de la photo de la nouvelle étiquette (distinct des photos d'état des lieux). */
export const RENEWAL_PHOTO_LABELS: Record<RenewalKind, string> = {
  ct: 'Nouveau contrôle technique',
  tailgate: 'Nouvelle étiquette contrôle hayon',
  antipollution: 'Nouvelle étiquette antipollution',
  extinguisher: 'Nouvelle étiquette extincteurs',
};

/** Hayon et extincteurs : mois et année seulement, comme sur l'étiquette. */
export const renewalByMonth = (kind: RenewalKind) => kind === 'tailgate' || kind === 'extinguisher';

/** Échéance affichée : « 11/2027 » au mois (hayon, extincteurs), « 14/03/2027 » sinon. */
export const renewalDueLabel = (kind: RenewalKind, iso: string) =>
  renewalByMonth(kind) ? monthLabel(iso) : formatDate(iso);

export const renewalKindOfPhoto = (label: string) =>
  RENEWAL_KINDS.find((kind) => RENEWAL_PHOTO_LABELS[kind] === label) ?? null;

const loose = (value: string) =>
  value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[-'’]/g, ' ');

const RENEWAL_RULES: Record<RenewalKind, (text: string) => boolean> = {
  ct: (text) => /controle technique|\bct\b/.test(text) && !/pre ?controle|preparation/.test(text),
  tailgate: (text) => /hayon/.test(text) && /controle|vgp|visite/.test(text),
  antipollution: (text) => /antipollution|anti pollution|opacite/.test(text),
  extinguisher: (text) => /extincteur/.test(text) && /controle|verification|visite|recharge/.test(text),
};

/**
 * Échéances renouvelées par les tâches de l'OR (même règle que la base) : « Contrôle technique » ou
 * « CT » (pas une préparation ni un pré-contrôle), contrôle ou visite du hayon, antipollution ou
 * opacité, contrôle des extincteurs (pas un remplacement seul).
 */
export function renewalKinds(texts: string[]): RenewalKind[] {
  const lines = texts.map(loose);
  return RENEWAL_KINDS.filter((kind) => lines.some(RENEWAL_RULES[kind]));
}

/**
 * Tâches de l'OR lues pour les renouvellements : demande (une par ligne) et travaux effectués (les
 * réparations à prévoir sont pour plus tard).
 */
export const renewalTexts = (
  requestedWork: string | null,
  lines: Pick<RoLine, 'description' | 'line_type' | 'kind'>[],
) => [
  ...(requestedWork ?? '').split('\n'),
  ...lines
    .filter((line) => line.kind === 'done' && line.line_type !== 'text')
    .map((line) => line.description),
];

/** Message de la base quand une nouvelle étiquette manque (ordre alphabétique des codes, comme elle). */
export function renewalBlocker(missing: RenewalKind[]): string | null {
  if (!missing.length) return null;
  const labels = [...missing].sort().map((kind) => RENEWAL_LABELS[kind].toLowerCase());
  return `Photo de la nouvelle étiquette obligatoire : ${labels.join(', ')}`;
}

/** Temps estimé par le technicien, à l'aveugle (le barème reste réservé au bureau). */
const hasTime = (line: RoLine) => line.estimated_hours !== null;

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;

/**
 * Ce qu'il reste à compléter avant « Travaux terminés » (mêmes règles que la base) : temps estimé de
 * chaque tâche, taille des pneus à 50 % ou HS, photo du contrôle technique (sauf remorque), photo de l'étiquette du
 * contrôle hayon HS, nouvelle étiquette de chaque échéance renouvelée, et tous les points de la fiche
 * quand la direction l'exige.
 */
export function finishBlockers(
  lines: RoLine[],
  inspection: InspectionData | null,
  photoLabels: string[],
  /** Fiche de contrôle complète exigée par la direction. */
  inspectionRequired = false,
  vehicleType: 'pl' | 'vul' | 'remorque' = 'pl',
  /** Échéances renouvelées sur l'OR dont la nouvelle étiquette n'est pas encore enregistrée. */
  missingRenewals: RenewalKind[] = [],
): string[] {
  const blockers: string[] = [];
  const timed = (kind: RoLine['kind']) =>
    lines.filter(
      (line) =>
        line.kind === kind &&
        // Forfaits « devis et facture seulement » : jamais montrés au technicien, rien à estimer
        line.visibility !== 'quote' &&
        (line.line_type === 'labor' || line.line_type === 'package') &&
        !hasTime(line),
    ).length;
  const done = timed('done');
  const planned = timed('planned');
  if (done) blockers.push(`Temps estimé manquant : ${plural(done, 'tâche')} des travaux effectués`);
  if (planned) blockers.push(`Temps estimé manquant : ${plural(planned, 'tâche')} à prévoir`);
  type Tire = { etat?: string | undefined; taille?: string | undefined };
  // Remorque par essieu : pneus de chaque essieu
  const trailer = vehicleType === 'remorque' && usesTrailerAxles(inspection);
  const tires: [string, Tire][] = trailer
    ? trailerAxles(inspection).map((axle, index): [string, Tire] => [
        `essieu ${index + 1}`,
        { etat: axle.pneus_etat, taille: axle.pneus_taille },
      ])
    : [
        ['avant', { etat: inspection?.pneus?.avant_etat, taille: inspection?.pneus?.avant_taille }],
        ['milieu', { etat: inspection?.pneus?.milieu_etat, taille: inspection?.pneus?.milieu_taille }],
        ['arrière', { etat: inspection?.pneus?.arriere_etat, taille: inspection?.pneus?.arriere_taille }],
        ...(inspection?.pneus?.essieux ?? []).map((axle, index): [string, typeof axle] => [
          `essieu ${index + 3}`,
          axle,
        ]),
      ];
  for (const [label, { etat, taille }] of tires) {
    if ((etat === '50' || etat === 'HS') && !taille?.trim()) {
      blockers.push(`Taille des pneus ${label} obligatoire (${etat === 'HS' ? 'HS' : '50 %'})`);
    }
  }
  if (ctPhotoRequired(vehicleType) && !hasCtPhoto(photoLabels)) {
    blockers.push('Photo du contrôle technique obligatoire');
  }
  if (inspection?.controles?.hayon === 'HS' && !photoLabels.includes(TAILGATE_PHOTO_LABEL)) {
    blockers.push('Photo de l’étiquette contrôle hayon obligatoire (HS)');
  }
  const renewal = renewalBlocker(missingRenewals);
  if (renewal) blockers.push(renewal);
  const missingPoints = inspectionRequired ? inspectionMissingPoints(inspection, vehicleType) : 0;
  if (missingPoints) {
    blockers.push(
      `Fiche de contrôle complète exigée : ${plural(missingPoints, 'point')} OK / 50 % / HS non renseigné${missingPoints > 1 ? 's' : ''}`,
    );
  }
  return blockers;
}

export type SeenState = 'new' | 'updated' | null;

/** « Nouveau » : jamais ouvert ; « Modifié » : affectation / planning / tâche changés depuis. */
export function seenState(order: RepairOrderOverview, seenAt: string | undefined): SeenState {
  if (!OPEN_STATUSES.includes(order.status)) return null;
  if (!seenAt) return 'new';
  return order.assignment_changed_at && order.assignment_changed_at > seenAt ? 'updated' : null;
}

const RECENT_DONE_DAYS = 7;

export type MyDay = {
  /** Prévus les jours précédents et pas terminés : reportés au jour même, jusqu'à leur fin. */
  carriedOver: RepairOrderOverview[];
  /** Prévus aujourd'hui à une heure donnée, par heure de début puis de fin. */
  timed: RepairOrderOverview[];
  /** Sans heure précisée (ou sans date) : à caser dans la journée. */
  flexible: RepairOrderOverview[];
  /** Terminés ces 7 derniers jours. */
  recentlyDone: RepairOrderOverview[];
};

const byTime = (a: RepairOrderOverview, b: RepairOrderOverview) =>
  `${a.planned_date ?? ''}${a.planned_start ?? ''}${a.planned_end ?? '99'}`.localeCompare(
    `${b.planned_date ?? ''}${b.planned_start ?? ''}${b.planned_end ?? '99'}`,
  );

/**
 * Journée du technicien : seulement les OR du jour (ceux prévus plus tard restent masqués jusqu'à
 * leur date), les OR pas terminés des jours précédents, triés par heure, et une catégorie
 * « flexible » pour ceux sans heure. Un OR commencé reste affiché quelle que soit sa date.
 */
export function planMyDay(orders: RepairOrderOverview[], today: string, now = Date.now()): MyDay {
  const day: MyDay = { carriedOver: [], timed: [], flexible: [], recentlyDone: [] };
  const limit = now - RECENT_DONE_DAYS * 86_400_000;
  for (const order of orders) {
    if (!OPEN_STATUSES.includes(order.status)) {
      if (new Date(order.updated_at ?? order.created_at).getTime() >= limit) day.recentlyDone.push(order);
      continue;
    }
    const started = order.status === 'in_progress' || Boolean(order.running_since);
    if (!order.planned_date) day.flexible.push(order);
    else if (order.planned_date < today) day.carriedOver.push(order);
    else if (order.planned_date > today && !started) continue;
    else if (order.planned_date === today && order.planned_start) day.timed.push(order);
    else day.flexible.push(order);
  }
  day.carriedOver.sort(byTime);
  day.timed.sort(byTime);
  // Les plus anciens d'abord : ils attendent depuis plus longtemps.
  day.flexible.sort((a, b) => a.created_at.localeCompare(b.created_at));
  day.recentlyDone.sort((a, b) => (b.updated_at ?? b.created_at).localeCompare(a.updated_at ?? a.created_at));
  return day;
}

// ---------------------------------------------------------------- Étiquette du contrôle hayon

/** Jours entre aujourd'hui et l'échéance (négatif : dépassée). */
export function daysUntil(date: string, today = todayIso()) {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}

/** Comme l'ancienne appli : échéance dans 30 jours ou moins → contrôle hayon « HS » (à faire). */
/** Contrôle hayon (mois d'échéance, valable jusqu'à la fin du mois) : OK, ou à faire. */
export function tailgateVerdict(month: string, today = todayIso()) {
  const days = daysUntil(monthEnd(month), today);
  if (days < 0) return { value: 'HS' as const, label: `À FAIRE · dépassé depuis ${-days} j` };
  if (days <= 30) return { value: 'HS' as const, label: `À FAIRE · échéance dans ${days} j` };
  return { value: 'OK' as const, label: `OK · valable encore ${days} jours` };
}
