import type { PartReference, PartStats } from './api';

/** Références comparées sans casse ni séparateurs : « 5010-477 842 » = « 5010477842 ». */
export const refKey = (value: string | null | undefined) =>
  (value ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const plainText = (value: string | null) => (value ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Une pièce de la liste : sa fiche et toutes ses références (constructeur et marques achetées). */
export interface PieceRow {
  part: PartStats;
  references: PartReference[];
}

/** Une ligne par pièce, ses références rattachées. */
export function buildPieces(parts: PartStats[], references: PartReference[]): PieceRow[] {
  const byPart = new Map<string, PartReference[]>();
  for (const reference of references) {
    byPart.set(reference.part_id, [...(byPart.get(reference.part_id) ?? []), reference]);
  }
  return parts.map((part) => ({ part, references: byPart.get(part.id) ?? [] }));
}

/**
 * Désignation, marque, véhicule, fournisseur ou référence (sans casse, espaces, tirets, points ni barres :
 * « Rx9767 BF » trouve « RX9767BF »). Une saisie qui ressemble à une référence (au moins un chiffre) est
 * aussi cherchée ainsi dans la désignation et la référence véhicule, comme dans la base (search_parts).
 */
export function partMatches(part: PartStats, search: string) {
  const term = plainText(search.trim());
  if (!term) return true;
  const key = refKey(search);
  const refFields = /[0-9]/.test(key)
    ? [part.manufacturer_ref, part.oem_ref, part.designation, part.vehicle_ref]
    : [part.manufacturer_ref, part.oem_ref];
  return (
    [
      part.designation,
      part.brand,
      part.vehicle_ref,
      part.supplier_name,
      part.manufacturer_ref,
      part.oem_ref,
    ].some((value) => plainText(value).includes(term)) ||
    (key !== '' && refFields.some((value) => refKey(value).includes(key)))
  );
}

/** Pièce trouvée par sa fiche ou l'une de ses références (constructeur ou de marque). */
export function pieceMatches(piece: PieceRow, search: string) {
  if (partMatches(piece.part, search)) return true;
  const term = plainText(search.trim());
  const key = refKey(search);
  return piece.references.some(
    (reference) =>
      (key !== '' && refKey(reference.ref).includes(key)) || plainText(reference.brand).includes(term),
  );
}

/** Texte d'une référence : « Const. 5010477842 » ou « Mann HU 711 ». */
export const referenceLabel = (reference: Pick<PartReference, 'kind' | 'ref' | 'brand'>) =>
  reference.kind === 'oem'
    ? `Const. ${reference.ref}`
    : [reference.brand, reference.ref].filter(Boolean).join(' ');

export const hasOemReference = (references: PartReference[]) =>
  references.some((reference) => reference.kind === 'oem');

export const hasOem = (piece: PieceRow) => hasOemReference(piece.references);
