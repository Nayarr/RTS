import { describe, expect, it } from 'vitest';
import type { CompanySettings } from '@/features/settings/api';
import { buildFormalNoticePdf } from './formal-notice-pdf';
import { formalNoticeText, type NoticeInvoice } from './formal-notice';

const company = {
  legal_name: 'RAPID TRUCK SERVICE',
  address_line: '19 rue Gaston Monmousseau',
  postal_code: '95190',
  city: 'Goussainville',
  email: 'atelier@rapidtruckservice.fr',
} as unknown as CompanySettings;

const invoices: NoticeInvoice[] = [
  {
    invoice_id: 'inv1',
    number: 'F2026-0153',
    issued_at: '2026-11-29T09:00:00Z',
    due_date: '2026-12-29',
    total_ttc: 353.4,
    balance_due: 353.4,
  },
  {
    invoice_id: 'inv2',
    number: 'F2026-0160',
    issued_at: '2026-12-02T09:00:00Z',
    due_date: '2027-01-01',
    total_ttc: 120,
    balance_due: 100,
  },
];

describe('mise en demeure : PDF', () => {
  it('lettre A4 : destinataire, recommandé, objet, texte, tableau des factures, total, mentions', async () => {
    const { doc, fileName } = await buildFormalNoticePdf({
      client: {
        name: 'Transports Morel',
        billing_address: '1 rue du Port\n95190 Goussainville',
        siret: null,
      },
      invoices,
      text: formalNoticeText(invoices, []),
      company,
      logo: null,
      now: new Date('2027-01-25T10:00:00'),
    });
    // Texte du document relu dans le PDF produit (« € » y est encodé à part)
    const raw = doc.output();
    expect(doc.getNumberOfPages()).toBe(1);
    expect(doc.internal.pageSize.getWidth()).toBeCloseTo(210, 0);
    for (const expected of [
      'MISE EN DEMEURE',
      'Lettre recommandée avec accusé de réception',
      'Objet : mise en demeure de payer · factures F2026-0153, F2026-0160',
      'Goussainville, le 25/01/2027',
      'Total restant dû',
      '453,40',
      'article 1344 du Code civil',
      'Transports Morel',
    ]) {
      expect(raw).toContain(expected);
    }
    expect(fileName).toBe('Mise_en_demeure_Transports_Morel_2027-01-25.pdf');
  });

  it('texte long : la lettre continue sur une deuxième page', async () => {
    const long = Array.from(
      { length: 30 },
      (_, index) => `Paragraphe ${index + 1}. ${'Texte. '.repeat(30)}`,
    ).join('\n\n');
    const { doc } = await buildFormalNoticePdf({
      client: { name: 'Transports Morel', billing_address: null, siret: null },
      invoices: invoices.slice(0, 1),
      text: long,
      company,
      logo: null,
    });
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  });
});
