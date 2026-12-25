import { describe, expect, it } from 'vitest';
import { docQuantity } from '@/lib/pdf-document';
import type { CompanySettings } from '@/features/settings/api';
import type { CreditNote, InvoiceLine, InvoiceOverview } from './api';
import { buildCreditNotePdf, buildInvoicePdf, invoiceDocumentLines } from './invoice-pdf';

const line = (patch: Partial<InvoiceLine>) =>
  ({
    line_type: 'labor',
    description: 'Remplacement embrayage',
    unit_price: 90,
    quantity: 6,
    discount_percent: 0,
    vat_rate: 20,
    ...patch,
  }) as InvoiceLine;

describe('lignes imprimées de la facture', () => {
  it('main d’œuvre : prix et total inchangés', () => {
    const [labor] = invoiceDocumentLines([line({})]);
    expect(labor).toMatchObject({ quantity: 6, unit_price: 90, net: 540 });
  });

  it('quantité sans unité, virgule française', () => {
    expect(docQuantity(6)).toBe('6');
    expect(docQuantity(1.5)).toBe('1,5');
  });
});

describe('conditions générales', () => {
  const invoice = {
    number: 'F1',
    created_at: '2026-11-03T10:00:00Z',
    issued_at: '2026-11-03T10:00:00Z',
    due_date: '2026-11-03',
    service_date: '2026-11-03',
    client_name: 'Client',
    client_address: '1 rue du Test',
    vehicle_label: 'AA-123-BB',
    repair_order_numbers: [],
    total_ht: 540,
    total_vat: 108,
    total_ttc: 648,
  } as unknown as InvoiceOverview;
  const company = (invoice_terms: string) =>
    ({
      legal_name: 'RTS',
      address_line: '19 rue Gaston Monmousseau',
      postal_code: '95190',
      city: 'Goussainville',
      default_vat_rate: 20,
      payment_terms_days: 30,
      invoice_legal_mentions: [],
      invoice_terms,
    }) as unknown as CompanySettings;

  it.each([
    ['facture émise', undefined],
    [
      'pro forma',
      {
        client: { name: 'C', billing_address: null, siret: null, email: null },
        accountType: 'comptant' as const,
        paymentTermsDays: 30,
      },
    ],
  ])('%s : une page de conditions à la fin', async (_label, proforma) => {
    const pages = async (terms: string) =>
      (
        await buildInvoicePdf({
          invoice,
          lines: [line({})],
          company: company(terms),
          logo: null,
          ...(proforma ? { proforma } : {}),
        })
      ).doc.getNumberOfPages();
    expect(await pages('1. OBJET\nConditions.')).toBe((await pages('')) + 1);
  });

  it('échéance imprimée : celle de la facture, selon le compte du client pour une pro forma', async () => {
    const content = async (input: object) =>
      (
        await buildInvoicePdf({ invoice, lines: [line({})], company: company(''), logo: null, ...input })
      ).doc.output();
    const issued = await content({
      invoice: { ...invoice, issued_at: '2026-12-21T10:00:00Z', due_date: '2026-12-21' },
    });
    expect(issued).toContain('À régler au plus tard le 21/12/2026.'.replace('À', '\xc0'));
    expect(issued).not.toContain('30 jours');
    const proforma = await content({
      proforma: {
        client: { name: 'C', billing_address: null, siret: null, email: null },
        accountType: 'prelevement_5',
        paymentTermsDays: 30,
        now: new Date('2026-12-21T10:00:00Z'),
      },
    });
    expect(proforma).toContain('au plus tard le 05/01/2027.');
  });

  it('facture sans véhicule, et son avoir : pas d’étiquette « Véhicule » vide', async () => {
    const label = 'Véhicule'.replace('é', '\xe9');
    const free = { ...invoice, vehicle_label: null, mileage: null } as InvoiceOverview;
    const note = {
      number: 'AV1',
      issued_at: '2026-11-04T10:00:00Z',
      amount_ht: 540,
      vat_rate: 20,
      total_vat: 108,
      total_ttc: 648,
      reason: null,
      margin_vat: null,
    } as unknown as CreditNote;
    for (const [value, shown] of [
      [invoice, true],
      [free, false],
    ] as const) {
      const pdf = await buildInvoicePdf({
        invoice: value,
        lines: [line({ line_type: 'consumable', description: 'Huile moteur' })],
        company: company(''),
        logo: null,
      });
      const credit = await buildCreditNotePdf({
        creditNote: note,
        invoice: value,
        company: company(''),
        logo: null,
      });
      for (const { doc, fileName } of [pdf, credit]) {
        expect(doc.output().includes(label)).toBe(shown);
        // Textes imprimés : entre parenthèses dans le PDF
        expect(doc.output()).not.toMatch(/\([^)\n]*(null|undefined)[^)\n]*\) Tj/);
        expect(fileName).not.toMatch(/null|undefined/);
      }
    }
  });
});
