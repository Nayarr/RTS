import type { MiscLine } from '@/features/catalogs/api';
import type { EditableLine, NewLine } from './lines';

/**
 * Ligne du bouton « Divers » → ligne à ajouter au devis ou à la facture (`AddLineButtons.onAdd`).
 * Type 'consumable' et libellé exact : la facture reprend la ligne du devis accepté, une seule fois.
 */
export const newLineFromMisc = (item: MiscLine): NewLine => ({
  line_type: 'consumable',
  description: item.label,
  unit_price: item.default_price,
  quantity: item.quantity,
  // Fournitures : montant des Réglages sans la remise du client, comme la ligne automatique
  ...(item.is_supplies && { discount_percent: 0 }),
});

const labelOf = (text: string) => (text.split('\n')[0] ?? '').trim().toLowerCase();

/** Ligne déjà sur le document (les fournitures s'y ajoutent d'office) : à signaler avant un doublon. */
export const hasMiscLine = (
  lines: Pick<EditableLine, 'line_type' | 'description'>[],
  item: Pick<MiscLine, 'label'>,
) =>
  lines.some((line) => line.line_type === 'consumable' && labelOf(line.description) === labelOf(item.label));
