import { decimalText, formatEuro, parseDecimal } from '@/lib/numbers';
import type { PaymentMethod } from './api';

/** Facture qui attend un règlement, dans la fenêtre « Encaisser un règlement ». */
export interface PayableInvoice {
  id: string;
  number: string;
  due_date: string | null;
  balance_due: number;
}

/** Montants saisis par facture cochée (texte du champ) ; une facture absente n'est pas cochée. */
export type ReceiptParts = Record<string, string>;

const cents = (value: number) => Math.round(value * 100);
const euros = (value: number) => value / 100;
/** Montant d'un champ en centimes : 0 si vide ou invalide (l'erreur s'affiche à part). */
const fieldCents = (value: string | undefined) => {
  const parsed = parseDecimal(value ?? '');
  return parsed === null || Number.isNaN(parsed) ? 0 : cents(parsed);
};

/** Factures émises pas encore soldées, la plus ancienne échéance d'abord. */
export function payableInvoices(
  invoices: {
    id: string;
    number: string | null;
    status: string | null;
    due_date: string | null;
    balance_due: number | null;
  }[],
): PayableInvoice[] {
  return invoices
    .filter((invoice) => invoice.status === 'issued' && (invoice.balance_due ?? 0) >= 0.01)
    .map(({ id, number, due_date, balance_due }) => ({
      id,
      number: number ?? '',
      due_date,
      balance_due: balance_due ?? 0,
    }))
    .sort(
      (a, b) =>
        (a.due_date ?? '').localeCompare(b.due_date ?? '') ||
        a.number.localeCompare(b.number, 'fr', { numeric: true }),
    );
}

/**
 * Répartit le montant reçu : les factures les plus anciennes sont soldées d'abord. Avec `only`
 * (factures cochées à la main), elles restent cochées même s'il ne leur revient rien.
 */
export function allocateReceipt(
  amount: string,
  invoices: PayableInvoice[],
  only?: ReceiptParts,
): ReceiptParts {
  let left = fieldCents(amount);
  const parts: ReceiptParts = {};
  for (const invoice of invoices) {
    if (only && !(invoice.id in only)) continue;
    const part = Math.min(left, cents(invoice.balance_due));
    if (part > 0) parts[invoice.id] = decimalText(euros(part));
    else if (only) parts[invoice.id] = '';
    left -= part;
  }
  return parts;
}

/** Coche ou décoche une facture ; cochée, elle prend ce qui reste à répartir. */
export function toggleInvoice(amount: string, parts: ReceiptParts, invoice: PayableInvoice): ReceiptParts {
  if (invoice.id in parts) {
    return Object.fromEntries(Object.entries(parts).filter(([id]) => id !== invoice.id));
  }
  const given = Object.values(parts).reduce((sum, value) => sum + fieldCents(value), 0);
  const part = Math.min(Math.max(0, fieldCents(amount) - given), cents(invoice.balance_due));
  return { ...parts, [invoice.id]: part > 0 ? decimalText(euros(part)) : '' };
}

const amountError = (value: string) =>
  value.trim() !== '' && !/^\d+([.,]\d{1,2})?$/.test(value.replace(/\s/g, ''))
    ? 'Nombre attendu (ex : 12,50)'
    : null;

/** « F1 », « F1 et F2 », « 3 factures ». */
const names = (invoices: PayableInvoice[]) =>
  invoices.length > 2
    ? `${invoices.length} factures`
    : invoices.map((invoice) => invoice.number).join(' et ');

export interface ReceiptSummary {
  received: number;
  given: number;
  /** Reste à répartir (négatif : trop réparti). */
  left: number;
  amountError: string | null;
  partErrors: Record<string, string>;
  /** Ce qui empêche d'enregistrer. */
  problem: string | null;
  /** Ce que deviennent les factures une fois le règlement enregistré. */
  outcome: string | null;
  /** Parts à enregistrer, quand tout est juste. */
  ready: { invoice_id: string; amount: number }[] | null;
}

export function summarizeReceipt(
  amount: string,
  parts: ReceiptParts,
  invoices: PayableInvoice[],
): ReceiptSummary {
  const error = amountError(amount);
  const received = error ? 0 : fieldCents(amount);
  const due = invoices.reduce((sum, invoice) => sum + cents(invoice.balance_due), 0);
  const partErrors: Record<string, string> = {};
  const given: { invoice: PayableInvoice; part: number }[] = [];
  for (const invoice of invoices) {
    const value = parts[invoice.id];
    if (value === undefined) continue;
    const invalid = amountError(value);
    const part = invalid ? 0 : fieldCents(value);
    if (invalid) partErrors[invoice.id] = invalid;
    else if (part > cents(invoice.balance_due))
      partErrors[invoice.id] = `Au plus ${formatEuro(invoice.balance_due)}`;
    // Cochée sans montant : il ne lui revient rien, elle n'est pas concernée par ce règlement
    if (part > 0) given.push({ invoice, part });
  }
  const total = given.reduce((sum, { part }) => sum + part, 0);
  const left = received - total;

  let problem: string | null = null;
  if (received > due) {
    problem = `Le client ne doit que ${formatEuro(euros(due))} : corrige le montant reçu.`;
  } else if (received > 0 && left > 0) {
    problem = `Il reste ${formatEuro(euros(left))} à répartir : coche une autre facture ou corrige le montant reçu.`;
  } else if (received > 0 && left < 0) {
    problem = `${formatEuro(euros(-left))} de trop dans la répartition : baisse le montant d’une facture.`;
  }

  const ok = received > 0 && left === 0 && Object.keys(partErrors).length === 0;
  let outcome: string | null = null;
  if (ok) {
    const settled = given.filter(({ invoice, part }) => part === cents(invoice.balance_due));
    const partial = given.filter(({ invoice, part }) => part < cents(invoice.balance_due));
    outcome = [
      settled.length > 0
        ? `${names(settled.map(({ invoice }) => invoice))} ${settled.length > 1 ? 'seront soldées' : 'sera soldée'}.`
        : null,
      ...partial.map(
        ({ invoice, part }) =>
          `Il restera ${formatEuro(euros(cents(invoice.balance_due) - part))} à payer sur ${invoice.number}.`,
      ),
    ]
      .filter(Boolean)
      .join(' ');
  }
  return {
    received: euros(received),
    given: euros(total),
    left: euros(left),
    amountError: error,
    partErrors,
    problem,
    outcome,
    ready: ok ? given.map(({ invoice, part }) => ({ invoice_id: invoice.id, amount: euros(part) })) : null,
  };
}

// ---------------------------------------------------------------- Règlements reçus

/** Paiement d'une facture du client, tel que lu en base. */
export interface ClientPaymentRow {
  id: string;
  amount_ttc: number;
  method: PaymentMethod;
  paid_on: string;
  note: string | null;
  created_at: string;
  receipt_id: string | null;
  reverses_payment_id: string | null;
  invoice: { id: string; number: string | null };
}

export interface ReceiptPart {
  invoiceId: string;
  number: string;
  amount: number;
}

/** Règlement reçu du client (un virement, un chèque…) et les factures qu'il a réglées. */
export interface ClientReceipt {
  /** Un de ses paiements : l'annuler annule tout le règlement. */
  paymentId: string;
  amount: number;
  method: PaymentMethod;
  paid_on: string;
  created_at: string;
  note: string | null;
  cancelled: boolean;
  parts: ReceiptPart[];
}

/** Montant d'un règlement : la somme de ses parts. */
export const receiptAmount = (parts: ReceiptPart[]) =>
  euros(parts.reduce((sum, part) => sum + cents(part.amount), 0));

/** Regroupe les paiements d'un même règlement, le plus récent d'abord. */
export function groupReceipts(rows: ClientPaymentRow[]): ClientReceipt[] {
  const cancelled = new Set(rows.map((row) => row.reverses_payment_id));
  const receipts = new Map<string, ClientReceipt>();
  for (const row of rows) {
    if (row.reverses_payment_id) continue;
    const key = row.receipt_id ?? row.id;
    const receipt = receipts.get(key) ?? {
      paymentId: row.id,
      amount: 0,
      method: row.method,
      paid_on: row.paid_on,
      created_at: row.created_at,
      note: row.note,
      cancelled: cancelled.has(row.id),
      parts: [],
    };
    receipt.parts.push({
      invoiceId: row.invoice.id,
      number: row.invoice.number ?? '',
      amount: row.amount_ttc,
    });
    receipts.set(key, receipt);
  }
  return [...receipts.values()]
    .map((receipt) => ({
      ...receipt,
      amount: receiptAmount(receipt.parts),
      parts: receipt.parts.sort((a, b) => a.number.localeCompare(b.number, 'fr', { numeric: true })),
    }))
    .sort((a, b) => b.paid_on.localeCompare(a.paid_on) || b.created_at.localeCompare(a.created_at));
}
