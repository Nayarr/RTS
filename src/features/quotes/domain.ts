import { nextPositionOf } from '@/features/documents/lines';
import type { QuoteLine, QuoteStatus } from './api';

export const QUOTE_STATUS_META: Record<QuoteStatus, { label: string; color: string }> = {
  draft: { label: 'À faire', color: '#6B7280' },
  in_progress: { label: 'En cours', color: '#C98A00' },
  sent: { label: 'Envoyé', color: '#4750B5' },
  accepted: { label: 'Accepté', color: '#2A6B52' },
  refused: { label: 'Refusé', color: '#B5453A' },
};

export const QUOTE_STATUS_ORDER: QuoteStatus[] = ['draft', 'in_progress', 'sent', 'accepted', 'refused'];

/**
 * Statut affiché : un devis abandonné l'est quel que soit son statut d'avant ; un devis accepté dont l'OR
 * est créé passe dans « Transformé en OR ».
 */
export type QuoteDisplayStatus = QuoteStatus | 'converted' | 'abandoned';

export const CONVERTED_META = { label: 'Transformé en OR', color: '#3F6F8F' };

export const ABANDONED_META = { label: 'Abandonné', color: '#7A5C4A' };

/** Le statut d'un devis abandonné (« accepté » : preuve de l'accord) ne change pas : toujours lire les deux. */
interface QuoteState {
  status: QuoteStatus;
  abandoned_at?: string | null;
}

export const isQuoteAbandoned = (quote: { abandoned_at?: string | null }) => Boolean(quote.abandoned_at);

/** Envoyé, réponse du client attendue. */
export const isQuoteSent = (quote: QuoteState) => quote.status === 'sent' && !isQuoteAbandoned(quote);

/** Encore à compléter ou en attente de réponse : ni répondu, ni abandonné. */
export const isQuoteOpen = (quote: QuoteState) =>
  quote.status !== 'accepted' && quote.status !== 'refused' && !isQuoteAbandoned(quote);

export function quoteDisplayStatus(
  quote: QuoteState & { order_created?: boolean | null },
): QuoteDisplayStatus {
  if (isQuoteAbandoned(quote)) return 'abandoned';
  return quote.status === 'accepted' && quote.order_created ? 'converted' : quote.status;
}

export function quoteStatusMeta(status: QuoteDisplayStatus) {
  if (status === 'abandoned') return ABANDONED_META;
  return status === 'converted' ? CONVERTED_META : QUOTE_STATUS_META[status];
}

/** Filtre de la liste : « Tous » et « Sans OR » ne montrent pas les devis abandonnés, « Abandonné » si. */
export type QuoteFilter = 'all' | 'no_order' | QuoteDisplayStatus;

export function matchesQuoteFilter(
  quote: QuoteState & { order_created?: boolean | null; repair_order_number?: string | null },
  filter: QuoteFilter,
) {
  const status = quoteDisplayStatus(quote);
  if (filter === 'all') return status !== 'abandoned';
  if (filter === 'no_order') return status !== 'abandoned' && !quote.repair_order_number;
  return status === filter;
}

/** Part des devis acceptés parmi ceux répondus, créés depuis `since` (AAAA-MM-JJ) ; null sans réponse. */
export function quoteAcceptanceRate(quotes: (QuoteState & { created_at: string })[], since: string) {
  const answered = quotes.filter(
    (quote) =>
      (quote.status === 'accepted' || quote.status === 'refused') &&
      !isQuoteAbandoned(quote) &&
      quote.created_at.slice(0, 10) >= since,
  );
  if (!answered.length) return null;
  return Math.round((answered.filter((quote) => quote.status === 'accepted').length / answered.length) * 100);
}

/** Un brouillon jamais numéroté se supprime ; tous les autres devis s'abandonnent. */
export const canDeleteQuote = (quote: QuoteState & { number: string | null }) =>
  quote.number === null && isQuoteOpen(quote) && quote.status !== 'sent';

/** La base refuse encore si un OR réalise le devis ou si une facture le reprend, avec un message qui dit quoi faire. */
export const canAbandonQuote = (quote: QuoteState & { number: string | null }) =>
  !isQuoteAbandoned(quote) && !canDeleteQuote(quote);

export const ABANDON_REASON_MAX = 500;

/** Mêmes règles que la base ; null si la raison est valable. */
export function abandonReasonError(reason: string) {
  const length = reason.trim().length;
  if (length === 0) return 'Indique la raison de l’abandon';
  if (length > ABANDON_REASON_MAX) return `Raison trop longue : ${ABANDON_REASON_MAX} caractères au plus`;
  return null;
}

export { computeTotals, lineNet, packageFitsVehicle, packagesFor } from '@/features/documents/lines';

/** « Travaux déjà effectués » imprimés sur le devis : seulement ceux qui ont un prix (comme l'ancienne appli). */
export const pricedDoneLines = (lines: QuoteLine[]) =>
  lines.filter((line) => line.section === 'done' && line.line_type !== 'text' && (line.unit_price ?? 0) > 0);

export const nextPosition = (lines: QuoteLine[], section: QuoteLine['section']) =>
  nextPositionOf(lines.filter((line) => line.section === section));

/** Un devis accepté ou abandonné est figé ; un devis rattaché ou transformé ne se modifie plus non plus. */
export const isQuoteLocked = (quote: QuoteState & { merged_into_repair_order_id: string | null }) =>
  quote.status === 'accepted' || isQuoteAbandoned(quote) || quote.merged_into_repair_order_id !== null;

interface ShareCompany {
  legal_name: string;
  address_line: string;
  postal_code: string;
  city: string;
  email: string | null;
}

/** Message d'envoi du lien à signer (texte de l'ancienne appli). */
export function quoteShareMessage(
  quote: { number: string | null; plate: string | null },
  link: string,
  company: ShareCompany,
) {
  const signature = [
    company.legal_name,
    `${company.address_line}, ${company.postal_code} ${company.city}`,
    company.email,
  ]
    .filter(Boolean)
    .join('\n');
  const vehicle = quote.plate ? ` pour le véhicule ${quote.plate}` : '';
  return {
    subject: `Devis ${quote.number ?? ''} · ${company.legal_name}`,
    body:
      `Bonjour,\n\nVeuillez trouver ci-dessous le lien vers votre devis ${quote.number ?? ''}${vehicle}. ` +
      `Vous pouvez le consulter et l'accepter en ligne en le signant :\n\n${link}\n\nCordialement,\n${signature}`,
    sms: `Bonjour, voici votre devis ${quote.number ?? ''} ${company.legal_name}${vehicle} : ${link}`,
  };
}
