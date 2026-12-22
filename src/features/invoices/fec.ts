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
 * par carte et en espèces seulement ; virements, chèques, prélèvements et effets n'y sont pas), compte
 * 411 du client en compte auxiliaire.
 */
export interface FecData extends AccountingData {
  /** Comptes 411 de chaque client : aucun, un, ou plusieurs (fiches fusionnées à la reprise). */
  accounts: Map<string, string[]>;
}

const CLIENTS: Account = { number: '411000', label: 'Clients' };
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

/** Comptes 411 d'un client : ligne « Compte comptable » des notes, sinon n° repris de GTA PRO. */
export function clientAccounts(client: { notes: string | null; legacy_key: string | null }): string[] {
  const line = /^\s*Compte comptable(?: GTA)?\s*:(.*)$/im.exec(client.notes ?? '')?.[1] ?? '';
  const found = line.match(/\b411\d{5}\b/g) ?? client.legacy_key?.match(/^GTA-(411\d{5})$/)?.slice(1) ?? [];
  return [...new Set(found)];
}

type Side = { account: Account; auxiliary?: [string, string]; debit: number; credit: number };
/** Montant signé (positif au débit) : négatif, il passe au crédit en valeur positive. */
const side = (account: Account, amount: number, auxiliary?: [string, string]): Side => ({
  account,
  auxiliary,
  debit: amount > 0 ? round(amount) : 0,
  credit: amount < 0 ? round(-amount) : 0,
});

/** HT d'un avoir réparti comme les lignes de la facture d'origine ; le reste d'arrondi au plus gros poste. */
function creditByAccount(data: FecData, note: AccountingCreditNote) {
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

/** Écritures VE2 et CA2 : caisse puis ventes, dans l'ordre des dates, chaque écriture équilibrée. */
export function fecSheet(data: FecData): AccountingSheet {
  const auxiliary = (item: { client_id: string; client_name: string | null }): [string, string] => [
    data.accounts.get(item.client_id)?.[0] ?? '',
    plain(item.client_name),
  ];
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
          line.auxiliary?.[0] ?? '',
          line.auxiliary?.[1] ?? '',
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
      side(CLIENTS, invoice.total_ttc, auxiliary(invoice)),
      side(VAT, -invoice.total_vat),
      ...salesByAccount(data, invoice, accountOf, LABOR).map(({ account, amount }) => side(account, -amount)),
    ],
  }));
  const creditNotes = data.creditNotes.map((note) => {
    const { vat, ttc } = creditTotals(note);
    return {
      day: parisDay(note.issued_at),
      piece: note.number,
      label: plain(`Avoir ${note.number} ${note.client_name ?? ''}`),
      lines: [
        side(CLIENTS, -ttc, auxiliary(note)),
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
      lines: [side(CASH, payment.amount_ttc), side(CLIENTS, -payment.amount_ttc, auxiliary(payment))],
    };
  });

  const byDay = (a: { day: string | null }, b: { day: string | null }) =>
    (a.day ?? '').localeCompare(b.day ?? '');
  return {
    name: 'Écritures',
    columns: ENTRY_COLUMNS,
    rows: [
      ...journal('CA2', 'Caisse', payments.sort(byDay)),
      ...journal('VE2', 'Ventes', [...invoices, ...creditNotes].sort(byDay)),
    ],
  };
}

const SHOWN = 10;
/** Clients présents dans le fichier sans compte 411, ou avec plusieurs comptes (le premier est utilisé). */
export function accountWarnings(data: FecData): { title: string; names: string }[] {
  const clients = new Map<string, string>();
  const exported = data.payments.filter((payment) => METHODS[payment.method]);
  for (const item of [...data.invoices, ...data.creditNotes, ...exported])
    clients.set(item.client_id, plain(item.client_name));
  const list = (keep: (count: number) => boolean) =>
    [...clients]
      .filter(([id]) => keep(data.accounts.get(id)?.length ?? 0))
      .map(([, name]) => name)
      .sort((a, b) => a.localeCompare(b, 'fr'));
  const names = (all: string[]) =>
    all.slice(0, SHOWN).join(', ') + (all.length > SHOWN ? ` et ${all.length - SHOWN} de plus` : '');
  const missing = list((count) => count === 0);
  const several = list((count) => count > 1);
  return [
    ...(missing.length > 0
      ? [
          {
            title: `Sans compte 411 dans le fichier : ${missing.length} client${missing.length > 1 ? 's' : ''}`,
            names: `${names(missing)}. Ajouter « Compte comptable : 411… » (8 chiffres) dans les notes de la fiche.`,
          },
        ]
      : []),
    ...(several.length > 0
      ? [
          {
            title: `Plusieurs comptes 411, premier utilisé : ${several.length} client${several.length > 1 ? 's' : ''}`,
            names: names(several),
          },
        ]
      : []),
  ];
}
