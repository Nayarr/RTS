import { describe, expect, it } from 'vitest';
import type { InvoiceLine, InvoiceOverview } from './api';
import {
  fecText,
  type AccountingCreditNote,
  type AccountingData,
  type AccountingPayment,
} from './accounting-export';
import { fecSheet } from './fec';

const invoice = (patch: Partial<InvoiceOverview> = {}) =>
  ({
    id: 'i1',
    number: 'F1',
    client_id: 'c1',
    client_name: 'Transports Martin',
    issued_at: '2026-12-15T10:00:00Z',
    total_ht: 390,
    total_vat: 78,
    total_ttc: 468,
    vat_scheme: 'normal',
    ...patch,
  }) as InvoiceOverview;
const line = (line_type: InvoiceLine['line_type'], net_ht: number, description = '') =>
  ({ line_type, net_ht, description }) as InvoiceLine;
const payment = (patch: Partial<AccountingPayment> = {}): AccountingPayment => ({
  id: 'p1',
  invoice_id: 'i1',
  paid_on: '2026-12-20',
  method: 'cash',
  amount_ttc: 100,
  note: null,
  recorder_name: null,
  invoice_number: 'F1',
  client_id: 'c1',
  client_name: 'Transports Martin',
  invoice_ht: 390,
  invoice_vat: 78,
  invoice_ttc: 468,
  ...patch,
});
const credit = (patch: Partial<AccountingCreditNote> = {}): AccountingCreditNote => ({
  id: 'n1',
  invoice_id: 'i1',
  number: 'AV1',
  issued_at: '2026-12-16T10:00:00Z',
  reason: null,
  amount_ht: 50,
  vat_rate: 20,
  total_vat: 10,
  total_ttc: 60,
  invoice_number: 'F1',
  client_id: 'c1',
  client_name: 'Transports Martin',
  vehicle_label: null,
  ...patch,
});
const base: AccountingData = {
  from: '2026-12-01',
  to: '2026-12-31',
  invoices: [invoice()],
  lines: new Map([['i1', [line('labor', 270), line('part', 120), line('text', 0)]]]),
  payments: [],
  creditNotes: [],
  marginRates: new Map(),
};

const records = (data: AccountingData) => {
  const sheet = fecSheet(data);
  return sheet.rows.map((row) => {
    expect(row).toHaveLength(sheet.columns.length);
    return Object.fromEntries(sheet.columns.map((column, index) => [column.header, row[index]]));
  });
};
/** [compte, débit, crédit] de chaque ligne. */
const amounts = (data: AccountingData) => records(data).map((row) => [row.CompteNum, row.Debit, row.Credit]);

describe('TXT comptable : ventes (VE2)', () => {
  it('facture : TVA et ventes au crédit, sans ligne client 411 ni colonnes auxiliaires', () => {
    expect(amounts(base)).toEqual([
      ['445711', 0, 78],
      ['706000', 0, 270],
      ['707100', 0, 120],
    ]);
    expect(records(base)[0]).toMatchObject({
      JournalCode: 'VE2',
      JournalLib: 'Ventes',
      EcritureNum: 'VE2-000001',
      EcritureDate: '20261215',
      CompteNum: '445711',
      PieceRef: 'F1',
      EcritureLib: 'Facture F1 Transports Martin',
    });
    const text = fecText(fecSheet(base));
    expect(text).toContain('445711\tTVA COLLECTEE\tF1\t');
    expect(text).not.toMatch(/\t411|CompAux/);
  });

  it('compte de vente selon la ligne', () => {
    const lines = [
      line('package', 10),
      line('subcontract', 10),
      line('consumable', 10, 'Huile 10W40'),
      line('consumable', 10, 'Fournitures et recyclage'),
      line('travel', 10),
      line('rental', 10),
    ];
    const data = {
      ...base,
      invoices: [invoice({ total_ht: 60, total_vat: 12, total_ttc: 72 })],
      lines: new Map([['i1', lines]]),
    };
    expect(amounts(data).slice(1)).toEqual([
      ['706000', 0, 20],
      ['707200', 0, 10],
      ['707500', 0, 10],
      ['708500', 0, 10],
      ['708300', 0, 10],
    ]);
  });

  it('sans TVA, sans lignes, ou véhicule vendu à la marge : montants justes', () => {
    const exempt = invoice({ total_vat: 0, total_ttc: 390 });
    expect(amounts({ ...base, invoices: [exempt], lines: new Map() })).toEqual([['706000', 0, 390]]);
    const sale = invoice({ vat_scheme: 'margin', total_ht: 11500, total_vat: 500, total_ttc: 12000 });
    expect(
      amounts({ ...base, invoices: [sale], lines: new Map([['i1', [line('vehicle', 12000)]]]) }),
    ).toEqual([
      ['445711', 0, 500],
      ['707000', 0, 11500],
    ]);
  });

  it('avoir : sens inverse, réparti comme la facture d’origine même hors période', () => {
    const data = { ...base, invoices: [], creditNotes: [credit()] };
    expect(amounts(data)).toEqual([
      ['445711', 10, 0],
      ['706000', 34.62, 0],
      ['707100', 15.38, 0],
    ]);
    expect(records(data)[0]).toMatchObject({
      JournalCode: 'VE2',
      EcritureLib: 'Avoir AV1 Transports Martin',
    });
  });
});

describe('TXT comptable : règlements (CA2)', () => {
  it('carte et espèces seulement, avant les ventes', () => {
    const methods = ['cash', 'card', 'bank_transfer', 'check', 'direct_debit', 'bill_of_exchange'] as const;
    const data = { ...base, payments: methods.map((method) => payment({ method })) };
    const rows = records(data);
    expect([...new Set(rows.map((row) => row.JournalCode))]).toEqual(['CA2', 'VE2']);
    expect(amounts(data).slice(0, 2)).toEqual([
      ['53100000', 100, 0],
      ['53100000', 100, 0],
    ]);
    const cash = rows.filter((row) => row.JournalCode === 'CA2');
    expect(cash).toHaveLength(2);
    expect(cash.map((row) => row.EcritureLib)).toContain('Règlement F1 Transports Martin (Carte bancaire)');
  });

  it('annulation : écriture inverse', () => {
    const data = { ...base, invoices: [], payments: [payment({ amount_ttc: -100 })] };
    expect(amounts(data)).toEqual([['53100000', 0, 100]]);
    expect(records(data)[0]?.EcritureLib).toBe('Annulation règlement F1 Transports Martin (Espèces)');
  });
});
