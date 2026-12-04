import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { uploadFile } from '@/features/files/api';
import type * as FilesApi from '@/features/files/api';
import { renderRoutes } from '@/test/render';
import type { ClientBilling, InvoiceOverview } from './api';
import {
  autoRemindersDone,
  createFormalNotice,
  fetchClientFormalNotices,
  fetchInvoiceFormalNotices,
  fetchInvoiceReminders,
  fetchNoticeInvoices,
  formalNoticeText,
  lateDays,
  markFormalNoticeSent,
  reminderTimeline,
  type FormalNotice,
  type InvoiceReminder,
  type NoticeInvoice,
} from './formal-notice';
import type * as FormalNoticeApi from './formal-notice';
import { buildFormalNoticePdf } from './formal-notice-pdf';
import { InvoiceRemindersCard } from './InvoiceRemindersCard';

vi.mock('./formal-notice', async (importOriginal) => ({
  ...(await importOriginal<typeof FormalNoticeApi>()),
  fetchInvoiceReminders: vi.fn(),
  fetchNoticeInvoices: vi.fn(),
  fetchInvoiceFormalNotices: vi.fn(),
  fetchClientFormalNotices: vi.fn(),
  createFormalNotice: vi.fn(),
  markFormalNoticeSent: vi.fn(),
}));
vi.mock('@/features/files/api', async (importOriginal) => ({
  ...(await importOriginal<typeof FilesApi>()),
  uploadFile: vi.fn(),
  fetchFileUrls: vi.fn(),
}));
vi.mock('./formal-notice-pdf', () => ({
  buildFormalNoticePdf: vi.fn(),
}));
vi.mock('@/features/documents/pdf-context', () => ({
  loadPdfContext: vi.fn().mockResolvedValue({ settings: { company: {} }, logo: null }),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const reminder = (level: number | null, sentAt: string, id = `r${level}`): InvoiceReminder => ({
  id,
  invoice_id: 'inv1',
  sent_at: sentAt,
  auto_level: level,
});
const REMINDERS = [
  reminder(1, '2027-01-04T08:00:00Z'),
  reminder(2, '2027-01-11T08:00:00Z'),
  reminder(3, '2027-01-18T08:00:00Z'),
];
const INVOICES: NoticeInvoice[] = [
  {
    invoice_id: 'inv1',
    number: 'F2026-0153',
    issued_at: '2026-11-29T09:00:00Z',
    due_date: '2026-12-29',
    total_ttc: 353.4,
    balance_due: 353.4,
  },
];

const invoice = (overrides: Partial<InvoiceOverview> = {}) =>
  ({
    id: 'inv1',
    number: 'F2026-0153',
    status: 'issued',
    client_id: 'c1',
    due_date: '2020-01-01',
    balance_due: 353.4,
    total_ttc: 353.4,
    ...overrides,
  }) as InvoiceOverview;
const client: ClientBilling = {
  name: 'Transports Morel',
  billing_address: '1 rue du Port',
  siret: null,
  email: null,
};

beforeEach(() => {
  vi.mocked(fetchInvoiceReminders).mockResolvedValue(REMINDERS);
  vi.mocked(fetchNoticeInvoices).mockResolvedValue(INVOICES);
  vi.mocked(fetchInvoiceFormalNotices).mockResolvedValue([]);
  vi.mocked(fetchClientFormalNotices).mockResolvedValue([]);
  vi.mocked(createFormalNotice).mockResolvedValue('notice1');
  vi.mocked(markFormalNoticeSent).mockResolvedValue(undefined);
  vi.mocked(uploadFile).mockResolvedValue('file1');
  vi.mocked(buildFormalNoticePdf).mockResolvedValue({
    doc: { output: () => new Blob(['%PDF'], { type: 'application/pdf' }) },
    fileName: 'Mise_en_demeure.pdf',
  } as unknown as Awaited<ReturnType<typeof buildFormalNoticePdf>>);
});

describe('mise en demeure : règles', () => {
  it('chronologie des trois niveaux, relances manuelles à part ; mise en demeure après la 3e', () => {
    const timeline = reminderTimeline([
      reminder(1, '2027-01-04T08:00:00Z'),
      reminder(null, '2027-01-06T08:00:00Z'),
    ]);
    expect(timeline.map((step) => [step.level, step.title, step.sent?.sent_at ?? null])).toEqual([
      [1, 'Rappel courtois', '2027-01-04T08:00:00Z'],
      [2, 'Relance ferme', null],
      [3, 'Dernière relance avant mise en demeure', null],
    ]);
    expect(autoRemindersDone(REMINDERS)).toBe(true);
    expect(autoRemindersDone(REMINDERS.slice(0, 2))).toBe(false);
    expect(lateDays('2026-12-29', '2027-01-25')).toBe(27);
    expect(lateDays('2027-02-01', '2027-01-25')).toBe(0);
  });

  it('texte : relances datées, facture, mise en demeure sous 8 jours, articles 1344 et L441-10, 40 €', () => {
    const text = formalNoticeText(INVOICES, REMINDERS);
    expect(text).toContain(
      'Malgré nos relances des 04/01/2027, 11/01/2027 et 18/01/2027, la facture F2026-0153',
    );
    expect(text).toContain('échue le 29/12/2026, reste impayée à ce jour.');
    expect(text).toContain('sous huit jours');
    expect(text).toContain('article 1344 du Code civil');
    expect(text).toContain('article L441-10 du Code de commerce');
    expect(text).toContain('indemnité forfaitaire pour frais de recouvrement de 40 €');
    expect(text).not.toContain('—');
  });

  it('plusieurs factures sans relance : total, pas de « Malgré »', () => {
    const second = { ...INVOICES[0]!, invoice_id: 'inv2', number: 'F2026-0160', balance_due: 100 };
    const text = formalNoticeText([INVOICES[0]!, second], []);
    expect(text.split('\n\n')[1]).toMatch(
      /^Les factures ci-dessous, d’un montant total restant dû de 453,40 € TTC/,
    );
  });
});

const renderCard = (overrides: Partial<InvoiceOverview> = {}, canAct = true) =>
  renderRoutes([
    {
      path: '/',
      element: <InvoiceRemindersCard invoice={invoice(overrides)} client={client} canAct={canAct} />,
    },
  ]);

describe('mise en demeure : carte « Relances de paiement »', () => {
  it('trois relances envoyées, bouton mis en avant, lettre préparée puis enregistrée', async () => {
    renderCard();
    const list = await screen.findByRole('list', { name: 'Relances automatiques' });
    await waitFor(() => expect(within(list).getAllByText('Envoyée')).toHaveLength(3));
    expect(list).toHaveTextContent('Dernière relance avant mise en demeure');
    const prepare = screen.getByRole('button', { name: /Préparer la mise en demeure/ });
    expect(prepare).toHaveAttribute('data-variant', 'destructive');

    await userEvent.click(prepare);
    const dialog = await screen.findByRole('dialog', { name: /Mise en demeure · Transports Morel/ });
    expect(within(dialog).getByRole('list', { name: 'Factures reprises dans la lettre' })).toHaveTextContent(
      'F2026-0153',
    );
    const text = within(dialog).getByLabelText('Texte de la lettre');
    await waitFor(() => expect(text).toHaveValue(formalNoticeText(INVOICES, REMINDERS)));
    await userEvent.clear(text);
    await userEvent.type(text, 'Madame, Monsieur,{enter}{enter}Texte relu.');

    await userEvent.click(within(dialog).getByRole('button', { name: /Enregistrer/ }));
    await waitFor(() =>
      expect(createFormalNotice).toHaveBeenCalledWith({
        clientId: 'c1',
        invoiceIds: ['inv1'],
        intro: 'Madame, Monsieur,\n\nTexte relu.',
        fileId: 'file1',
      }),
    );
    expect(uploadFile).toHaveBeenCalledWith(expect.any(File), {
      category: 'document_pdf',
      name: 'Mise_en_demeure.pdf',
    });
    expect(vi.mocked(buildFormalNoticePdf).mock.calls[0]?.[0]).toMatchObject({
      client: { name: 'Transports Morel' },
      text: 'Madame, Monsieur,\n\nTexte relu.',
    });
  });

  it('avant la 3e relance : bouton discret ; comptable : consultation seule', async () => {
    vi.mocked(fetchInvoiceReminders).mockResolvedValue(REMINDERS.slice(0, 1));
    const { unmount } = renderCard();
    expect(await screen.findByRole('button', { name: /Préparer la mise en demeure/ })).toHaveAttribute(
      'data-variant',
      'outline',
    );
    unmount();
    renderCard({}, false);
    await screen.findByRole('list', { name: 'Relances automatiques' });
    expect(screen.queryByRole('button', { name: /Préparer la mise en demeure/ })).toBeNull();
  });

  it('lettre enregistrée : marquée envoyée en recommandé avec son numéro', async () => {
    const notice = {
      id: 'notice1',
      client_id: 'c1',
      invoice_ids: ['inv1'],
      total_due: 353.4,
      intro: 'x',
      file_id: 'file1',
      created_at: '2027-01-25T10:00:00Z',
      created_by: null,
      sent_at: null,
      sent_by: null,
      registered_number: null,
    } satisfies FormalNotice;
    vi.mocked(fetchInvoiceFormalNotices).mockResolvedValue([notice]);
    renderCard();
    const notices = await screen.findByRole('list', { name: 'Mises en demeure' });
    expect(notices).toHaveTextContent('Mise en demeure du 25/01/2027');
    expect(notices).toHaveTextContent('À envoyer en recommandé');
    await userEvent.click(within(notices).getByRole('button', { name: /Marquer envoyée/ }));
    await userEvent.type(await screen.findByLabelText('N° de recommandé (facultatif)'), '1A 234');
    await userEvent.click(screen.getByRole('button', { name: 'Marquer envoyée' }));
    await waitFor(() => expect(markFormalNoticeSent).toHaveBeenCalledWith('notice1', '1A 234'));
  });

  it('facture soldée sans relance : pas de carte', async () => {
    vi.mocked(fetchInvoiceReminders).mockResolvedValue([]);
    renderCard({ balance_due: 0 });
    await waitFor(() => expect(fetchInvoiceFormalNotices).toHaveBeenCalled());
    expect(screen.queryByRole('heading', { name: 'Relances de paiement' })).toBeNull();
  });
});
