import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchClientContact } from '@/features/documents/client-contact';
import type * as ClientContact from '@/features/documents/client-contact';
import { fetchSettings, type Settings } from '@/features/settings/api';
import type * as SettingsApi from '@/features/settings/api';
import { renderRoutes } from '@/test/render';
import { shareInvoice, type InvoiceOverview } from './api';
import type * as InvoicesApi from './api';
import {
  fetchInvoiceClientMessages,
  invoiceMessageChoices,
  recordInvoiceClientMessage,
  suggestedInvoiceMessage,
  type InvoiceSentMessage,
} from './invoice-client-messages';
import type * as InvoiceMessages from './invoice-client-messages';
import { InvoiceClientMessagesCard } from './InvoiceClientMessagesCard';

vi.mock('./invoice-client-messages', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoiceMessages>()),
  fetchInvoiceClientMessages: vi.fn(),
  recordInvoiceClientMessage: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoicesApi>()),
  shareInvoice: vi.fn(),
}));
vi.mock('@/features/settings/api', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsApi>()),
  fetchSettings: vi.fn(),
}));
vi.mock('@/features/documents/client-contact', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientContact>()),
  fetchClientContact: vi.fn(),
  updateClientContact: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const company = {
  legal_name: 'RAPID TRUCK SERVICE',
  address_line: '19 rue Gaston Monmousseau',
  postal_code: '95190',
  city: 'Goussainville',
  email: 'atelier@rapidtruckservice.fr',
};

const invoice = (overrides: Partial<InvoiceOverview> = {}) =>
  ({
    id: 'inv1',
    number: 'F2026-0153',
    status: 'issued',
    client_id: 'c1',
    vehicle_label: 'GH-482-TK',
    issued_at: '2026-11-29T09:00:00Z',
    due_date: '2026-12-29',
    total_ttc: 353.4,
    balance_due: 353.4,
    repair_order_ids: ['ro1'],
    repair_order_numbers: ['OR00077'],
    ...overrides,
  }) as InvoiceOverview;

const sent = (
  type: InvoiceSentMessage['message_type'],
  invoiceId: string | null = null,
  id = type,
): InvoiceSentMessage => ({
  id,
  message_type: type,
  channel: 'sms',
  sent_at: '2026-11-27T08:00:00Z',
  invoice_id: invoiceId,
});

beforeEach(() => {
  vi.mocked(fetchInvoiceClientMessages).mockResolvedValue([]);
  vi.mocked(recordInvoiceClientMessage).mockResolvedValue(undefined);
  vi.mocked(shareInvoice).mockResolvedValue('tok-facture');
  vi.mocked(fetchSettings).mockResolvedValue({ company } as unknown as Settings);
  vi.mocked(fetchClientContact).mockResolvedValue({ email: 'compta@morel.fr', phone: '06 12 34 56 78' });
});

describe('facture : messages au client, règles', () => {
  it('boutons : « Véhicule prêt » seulement avec un OR et s’il n’est pas déjà parti', () => {
    expect(invoiceMessageChoices(true, [])).toEqual(['invoice_link', 'vehicle_ready']);
    expect(invoiceMessageChoices(true, [sent('vehicle_ready')])).toEqual(['invoice_link']);
    expect(invoiceMessageChoices(false, [])).toEqual(['invoice_link']);
  });

  it('suggestion : la facture émise tant qu’elle n’est pas partie, rien sur un brouillon', () => {
    expect(suggestedInvoiceMessage(true, [], 'inv1')).toBe('invoice_link');
    expect(suggestedInvoiceMessage(true, [sent('invoice_link', 'inv1')], 'inv1')).toBeNull();
    expect(suggestedInvoiceMessage(true, [sent('invoice_link', 'autre')], 'inv1')).toBe('invoice_link');
    expect(suggestedInvoiceMessage(false, [], 'inv1')).toBeNull();
  });
});

const renderCard = (overrides: Partial<InvoiceOverview> = {}) =>
  renderRoutes([{ path: '/', element: <InvoiceClientMessagesCard invoice={invoice(overrides)} /> }]);

describe('facture : carte « Informer le client »', () => {
  it('« Facture disponible » en vert, lien de la facture dans le message, envoi tracé sur la facture', async () => {
    renderCard();
    const available = await screen.findByRole('button', { name: 'Facture disponible' });
    await waitFor(() => expect(available).toHaveAttribute('data-variant', 'default'));
    expect(screen.getByRole('button', { name: 'Véhicule prêt' })).toHaveAttribute('data-variant', 'outline');
    expect(screen.getByText(/Suggestion : « Facture disponible »/)).toBeInTheDocument();

    await userEvent.click(available);
    const dialog = await screen.findByRole('dialog', { name: 'Facture disponible' });
    expect(shareInvoice).toHaveBeenCalledWith('inv1');
    const sms = within(dialog).getByRole('link', { name: /Envoyer par SMS/ });
    expect(decodeURIComponent(sms.getAttribute('href') ?? '')).toContain('/d/tok-facture');
    sms.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(sms);
    await waitFor(() =>
      expect(recordInvoiceClientMessage).toHaveBeenCalledWith(
        expect.objectContaining({ invoiceId: 'inv1', type: 'invoice_link', channel: 'sms' }),
      ),
    );
  });

  it('« Véhicule prêt » : texte de l’OR avec l’immatriculation de la facture', async () => {
    renderCard();
    await userEvent.click(await screen.findByRole('button', { name: 'Véhicule prêt' }));
    const dialog = await screen.findByRole('dialog', { name: 'Véhicule prêt' });
    const mail = within(dialog).getByRole('link', { name: /Envoyer par e-mail/ });
    expect(decodeURIComponent(mail.getAttribute('href') ?? '')).toContain(
      'Votre véhicule GH-482-TK est prêt',
    );
  });

  it('messages déjà envoyés depuis l’OR rappelés, « Véhicule prêt » retiré une fois parti', async () => {
    vi.mocked(fetchInvoiceClientMessages).mockResolvedValue([
      sent('vehicle_received'),
      sent('vehicle_ready'),
    ]);
    renderCard();
    const list = await screen.findByRole('list', { name: 'Messages déjà envoyés' });
    expect(list).toHaveTextContent('Véhicule pris en charge · envoyé le 27/11/2026 par SMS (depuis l’OR)');
    expect(list).toHaveTextContent('Véhicule prêt · envoyé le 27/11/2026 par SMS (depuis l’OR)');
    expect(screen.queryByRole('button', { name: 'Véhicule prêt' })).toBeNull();
  });

  it('facture sans OR : seulement « Facture disponible »', async () => {
    renderCard({ repair_order_ids: [], repair_order_numbers: [] });
    expect(await screen.findByRole('button', { name: 'Facture disponible' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Véhicule prêt' })).toBeNull();
  });

  it('brouillon : carte grisée, boutons inactifs', async () => {
    renderCard({ status: 'draft', number: null });
    expect(await screen.findByText('Émets la facture pour l’envoyer.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Facture disponible' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Facture disponible' })).toHaveAttribute(
      'data-variant',
      'outline',
    );
  });
});
