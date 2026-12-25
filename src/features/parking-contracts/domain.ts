import type { ParkingContract, ParkingLine } from './api';

/** Durée de location : mois par mois (reconduction tacite) ou nombre de mois fixé. */
export const MONTHS = [
  'janvier',
  'février',
  'mars',
  'avril',
  'mai',
  'juin',
  'juillet',
  'août',
  'septembre',
  'octobre',
  'novembre',
  'décembre',
];

const pad = (value: number) => String(value).padStart(2, '0');

/** Date + n mois, ramenée au dernier jour du mois s'il est plus court (même calcul que la base). */
export function addMonths(iso: string, months: number): string {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = index - y * 12;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return `${y}-${pad(m + 1)}-${pad(Math.min(day, last))}`;
}

export function addDays(iso: string, days: number): string {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** « 24/12/2026 » */
export const frDate = (iso: string | null | undefined) =>
  iso ? iso.slice(0, 10).split('-').reverse().join('/') : '-';

/** « 24 décembre 2026 » (1er du mois compris). */
export function longDate(iso: string): string {
  const [year, month = 1, day = 1] = iso.slice(0, 10).split('-').map(Number);
  return `${day === 1 ? '1er' : day} ${MONTHS[month - 1]} ${year}`;
}

export const round2 = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

export const placesOf = (lines: ParkingLine[]) => lines.reduce((sum, line) => sum + line.quantity, 0);
export const monthlyHt = (lines: ParkingLine[]) =>
  round2(lines.reduce((sum, line) => sum + line.quantity * line.unit_price, 0));

export const placesLabel = (count: number) => `${count} place${count > 1 ? 's' : ''}`;

export interface Period {
  from: string;
  to: string;
}

/** Période n (0 : la première) : comptée depuis le premier jour, sans décalage après un mois court. */
export const periodAt = (start: string, index: number): Period => ({
  from: addMonths(start, index),
  to: addDays(addMonths(start, index + 1), -1),
});

/** Rang de la période qui contient ce jour (0 avant le début). */
export function periodIndex(start: string, day: string): number {
  let index = 0;
  while (addMonths(start, index + 1) <= day) index += 1;
  return index;
}

/** Dernier jour d'un contrat à durée fixée. */
export const fixedEnd = (start: string, months: number) => addDays(addMonths(start, months), -1);

/** Prochaines factures à la création : la période en cours (ou la première), puis les suivantes. */
export function plannedInvoices(
  start: string,
  durationMonths: number | null,
  today: string,
  max = 3,
): { periods: Period[]; more: number } {
  const first = start > today ? 0 : periodIndex(start, today);
  const left = durationMonths === null ? null : Math.max(durationMonths - first, 0);
  const shown = Math.min(max, left ?? max);
  return {
    periods: Array.from({ length: shown }, (_, index) => periodAt(start, first + index)),
    more: left === null ? 0 : left - shown,
  };
}

/** Préavis d'un professionnel (et du bailleur) avant l'échéance mensuelle. */
export const NOTICE_DAYS = 15;

/**
 * Fin proposée à l'arrêt : la fin de la période en cours ; professionnel mois par mois prévenu
 * à moins de 15 jours de l'échéance : la fin de la période suivante.
 */
export function suggestedEnd(
  contract: Pick<ParkingContract, 'start_date' | 'duration_months' | 'client_kind' | 'end_date'>,
  today: string,
): string {
  if (contract.start_date > today) return addDays(contract.start_date, -1);
  const index = periodIndex(contract.start_date, today);
  const current = periodAt(contract.start_date, index).to;
  if (contract.duration_months !== null) return current;
  const late = contract.client_kind !== 'individual' && addDays(today, NOTICE_DAYS) > current;
  return late ? periodAt(contract.start_date, index + 1).to : current;
}

/** Places d'une ligne de liste : « 5 × 100 € », « 1 × 100 € · 1 × 250 € ». */
export const linesSummary = (lines: ParkingLine[], money: (value: number) => string) =>
  lines.map((line) => `${line.quantity} × ${money(line.unit_price)}`).join(' · ');

export function contractStatus(
  contract: Pick<ParkingContract, 'status' | 'drafts' | 'end_on' | 'start_date' | 'withdrawn_at'>,
): { label: string; tone: string } {
  if (contract.withdrawn_at) return { label: 'Rétracté', tone: 's-grey' };
  if (contract.status === 'ended')
    return contract.end_on && contract.end_on < contract.start_date
      ? { label: 'Annulé', tone: 's-grey' }
      : { label: 'Terminé', tone: 's-grey' };
  if (contract.drafts > 0) return { label: 'Facture à valider', tone: 's-warn' };
  if (contract.status === 'upcoming') return { label: 'À venir', tone: 's-blue' };
  if (contract.end_on) return { label: `Fin le ${frDate(contract.end_on)}`, tone: 's-grey' };
  return { label: 'En cours', tone: 's-ok' };
}
