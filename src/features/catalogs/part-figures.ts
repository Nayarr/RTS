import { formatEuro } from '@/lib/numbers';
import type { PartFigures } from './api';

/** « 2026-12-03 » → « 03/12/2026 ». */
export const frDate = (iso: string | null | undefined) => {
  if (!iso) return '';
  const [year, month, day] = iso.slice(0, 10).split('-');
  return `${day}/${month}/${year}`;
};

/** « 2026-12-03 » → « 03/12 ». */
export const shortDate = (iso: string | null | undefined) => frDate(iso).slice(0, 5);

/** « +6,9 % ». */
export const percentLabel = (value: number) =>
  `${value > 0 ? '+' : ''}${String(Math.round(value * 10) / 10).replace('.', ',')} %`;

/** Hausse au dernier achat (chez le même fournisseur), ou null. */
export const risePercent = (figures: PartFigures | undefined) =>
  figures?.rise_percent !== null && figures?.rise_percent !== undefined && figures.rise_percent > 0
    ? figures.rise_percent
    : null;

/**
 * Alerte de hausse de la fiche : « Hausse chez Distri PL : 12,40 € le 03/12, contre 11,60 € le 14/11
 * (+6,9 %). La même pièce est à 11,90 € chez Autodistribution. »
 */
export function riseAlert(figures: PartFigures | undefined): string | null {
  const rise = risePercent(figures);
  if (!figures || rise === null) return null;
  const text =
    `Hausse chez ${figures.last_supplier_name ?? 'le fournisseur'} : ${formatEuro(figures.last_price)} le ` +
    `${shortDate(figures.last_on)}, contre ${formatEuro(figures.previous_price)} le ${shortDate(figures.previous_on)} ` +
    `(${percentLabel(rise)}).`;
  const cheaper =
    figures.other_price !== null && figures.last_price !== null && figures.other_price < figures.last_price;
  return cheaper
    ? `${text} La même pièce est à ${formatEuro(figures.other_price)} chez ${figures.other_supplier_name}.`
    : text;
}

/** « Mann HU 711 » : marque et référence d'un achat. */
export const brandRef = (brand: string | null | undefined, ref: string | null | undefined) =>
  [brand, ref].filter(Boolean).join(' ');
