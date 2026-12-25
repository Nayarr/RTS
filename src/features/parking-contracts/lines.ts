import { decimalText, parseDecimal } from '@/lib/numbers';
import type { ParkingLine } from './api';
import { round2 } from './domain';

/** Ligne en cours de saisie (textes des champs). */
export interface DraftLine {
  key: string;
  label: string;
  quantity: string;
  unit_price: string;
}

let nextKey = 0;
export const emptyLine = (): DraftLine => ({
  key: `line-${(nextKey += 1)}`,
  label: '',
  quantity: '1',
  unit_price: '',
});
export const toDraft = (line: ParkingLine): DraftLine => ({
  ...emptyLine(),
  label: line.label,
  quantity: String(line.quantity),
  unit_price: decimalText(line.unit_price),
});

const quantityOf = (line: DraftLine) =>
  /^\s*\d+\s*$/.test(line.quantity) ? Number(line.quantity) : Number.NaN;

export const draftTotal = (line: DraftLine) =>
  round2((quantityOf(line) || 0) * (parseDecimal(line.unit_price) || 0));

/** Lignes prêtes à enregistrer, ou null tant qu'un nombre ou un prix manque ou est faux. */
export function parseLines(lines: DraftLine[]): ParkingLine[] | null {
  const parsed = lines.map((line) => ({
    label: line.label.trim(),
    quantity: quantityOf(line),
    unit_price: parseDecimal(line.unit_price) ?? Number.NaN,
  }));
  const valid = parsed.every(
    ({ quantity, unit_price }) =>
      quantity >= 1 && quantity <= 1000 && unit_price > 0 && round2(unit_price) === unit_price,
  );
  return parsed.length > 0 && valid ? parsed : null;
}
