import type { InvoiceLine } from './api';
import {
  ENTRY_COLUMNS,
  compactDay,
  creditTotals,
  netOf,
  round,
  salesByAccount,
  sum,
  type Account,
  type AccountingCreditNote,
  type AccountingData,
  type AccountingPayment,
  type AccountingSheet,
  type SheetCell,
} from './accounting-export';
import { parisDay } from '@/lib/paris-day';

/**
 * TXT comptable selon les règles du cabinet : journal VE2 (factures et avoirs), journal CA2 (règlements
 * par carte et en espèces seulement ; virements, chèques, prélèvements et effets n'y sont pas). Les lignes
 * des comptes clients (411…) n'y sont pas : les écritures n'ont donc pas leur contrepartie client.
 */
const COLUMNS = ENTRY_COLUMNS.filter(({ header }) => header !== 'CompAuxNum' && header !== 'CompAuxLib');

const VAT: Account = { number: '445711', label: 'TVA COLLECTEE' };
const CASH: Account = { number: '53100000', label: 'Caisse' };
const LABOR: Account = { number: '706000', label: 'M/O MECANIQUE' };
const VEHICLES: Account = { number: '707000', label: 'VENTE VEHICULE OCCASION' };
const PARTS: Account = { number: '707100', label: 'PIECES ET PNEUMATIQUES' };
const OILS: Account = { number: '707200', label: 'HUILES' };
const SUPPLIES: Account = { number: '707500', label: 'PETITES FOURNITURES' };
const RENTALS: Account = { number: '708300', label: 'LOCATIONS' };
const TRAVEL: Account = { number: '708500', label: 'DEPLACEMENTS' };

const METHODS: Partial<Record<AccountingPayment['method'], string>> = {
  card: 'Carte bancaire',
  cash: 'Espèces',
};

/** Compte de vente d'une ligne ; main d'œuvre, forfaits et sous-traitance en 706000. */
function accountOf(line: Pick<InvoiceLine, 'line_type' | 'description'>): Account {
  switch (line.line_type) {
    case 'part':
      return PARTS;
    case 'consumable':
      return /huile/i.test(line.description ?? '') ? OILS : SUPPLIES;
    case 'rental':
      return RENTALS;
    case 'travel':
      return TRAVEL;
    case 'vehicle':
      return VEHICLES;
    default:
      return LABOR;
  }
}

type Side = { account: Account; debit: number; credit: number };
/** Montant signé (positif au débit) : négatif, il passe au crédit en valeur positive. */
const side = (account: Account, amount: number): Side => ({
  account,
  debit: amount > 0 ? round(amount) : 0,
  credit: amount < 0 ? round(-amount) : 0,
});

/** HT d'un avoir réparti comme les lignes de la facture d'origine ; le reste d'arrondi au plus gros poste. */
function creditByAccount(data: AccountingData, note: AccountingCreditNote) {
  const nets = new Map<string, { account: Account; net: number }>();
  for (const line of data.lines.get(note.invoice_id) ?? []) {
    if (line.line_type === 'text') continue;
    const account = accountOf(line);
    nets.set(account.number, { account, net: (nets.get(account.number)?.net ?? 0) + netOf(line) });
  }
  const parts = [...nets.values()].sort((a, b) => b.net - a.net);
  const total = sum(parts, (part) => part.net);
  if (total <= 0) return [{ account: LABOR, amount: note.amount_ht }];
  const shares = parts.map(({ account, net }) => ({
    account,
    amount: round((note.amount_ht * net) / total),
  }));
  shares[0]!.amount = round(shares[0]!.amount + note.amount_ht - sum(shares, (share) => share.amount));
  return shares;
}

/** Tirets longs remplacés, espaces regroupés. */
const plain = (value: string | null) =>
  (value ?? '')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();

/** Écritures VE2 et CA2 : caisse puis ventes, dans l'ordre des dates, sans les lignes clients (411…). */
export function fecSheet(data: AccountingData): AccountingSheet {
  const journal = (
    code: string,
    name: string,
    entries: { day: string | null; piece: string | null; label: string; lines: Side[] }[],
  ) =>
    entries.flatMap(({ day, piece, label, lines }, index) =>
      lines
        .filter((line) => line.debit !== 0 || line.credit !== 0)
        .map((line): SheetCell[] => [
          code,
          name,
          `${code}-${String(index + 1).padStart(6, '0')}`,
          compactDay(day),
          line.account.number,
          line.account.label,
          piece,
          compactDay(day),
          label,
          line.debit,
          line.credit,
          '',
          '',
          compactDay(day),
          null,
          '',
        ]),
    );

  const invoices = data.invoices.map((invoice) => ({
    day: parisDay(invoice.issued_at),
    piece: invoice.number,
    label: plain(`Facture ${invoice.number ?? ''} ${invoice.client_name ?? ''}`),
    lines: [
      side(VAT, -invoice.total_vat),
      ...salesByAccount(data, invoice, accountOf, LABOR).map(({ account, amount }) => side(account, -amount)),
    ],
  }));
  const creditNotes = data.creditNotes.map((note) => {
    const { vat } = creditTotals(note);
    return {
      day: parisDay(note.issued_at),
      piece: note.number,
      label: plain(`Avoir ${note.number} ${note.client_name ?? ''}`),
      lines: [
        side(VAT, vat),
        ...creditByAccount(data, note).map(({ account, amount }) => side(account, amount)),
      ],
    };
  });
  const payments = data.payments.flatMap((payment) => {
    const method = METHODS[payment.method];
    if (!method) return [];
    // Annulation d'un paiement (montant négatif) : écriture inverse
    const kind = payment.amount_ttc < 0 ? 'Annulation règlement' : 'Règlement';
    return {
      day: payment.paid_on,
      piece: payment.invoice_number,
      label: plain(`${kind} ${payment.invoice_number ?? ''} ${payment.client_name ?? ''} (${method})`),
      lines: [side(CASH, payment.amount_ttc)],
    };
  });

  const byDay = (a: { day: string | null }, b: { day: string | null }) =>
    (a.day ?? '').localeCompare(b.day ?? '');
  return {
    name: 'Écritures',
    columns: COLUMNS,
    rows: [
      ...journal('CA2', 'Caisse', payments.sort(byDay)),
      ...journal('VE2', 'Ventes', [...invoices, ...creditNotes].sort(byDay)),
    ],
  };
}
