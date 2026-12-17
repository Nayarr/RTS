/** Forfaits de l'OR montrés au client qui signe (borne, lien e-mail, écran de création). */
export interface PackagesSummaryData {
  /** Forfaits dans l'ordre de l'OR, prix HT (remise comprise). */
  items: { name: string; price: number }[];
  /** Autres tâches de l'OR : facturées au temps passé. */
  tasks: string[];
  /** Taux de TVA du client (0 s'il est exonéré). */
  vat_rate: number;
}

export interface PackagesTotals {
  ht: number;
  vat: number;
  ttc: number;
}

const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * Total à signer : seulement si tout l'OR est au forfait (une tâche au temps passé n'a pas de prix).
 * Le déplacement d'un dépannage, au prix connu, est compté dans le total.
 */
export function packagesTotals(
  summary: PackagesSummaryData,
  roadsidePrice: number | null = null,
): PackagesTotals | null {
  if (summary.items.length === 0 || summary.tasks.length > 0) return null;
  const ht = cents(summary.items.reduce((sum, item) => sum + item.price, 0) + (roadsidePrice ?? 0));
  const vat = cents((ht * summary.vat_rate) / 100);
  return { ht, vat, ttc: cents(ht + vat) };
}

/** Taux affiché : « 20 % », « 5,5 % ». */
export const formatVatRate = (rate: number) => `${String(rate).replace('.', ',')} %`;
