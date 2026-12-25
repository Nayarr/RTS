import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import { fetchSettings, type Settings } from '@/features/settings/api';
import type * as SettingsApi from '@/features/settings/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { abandonQuote, fetchQuote, fetchQuotes, restoreQuote, type QuoteOverview } from './api';
import type * as QuotesApi from './api';
import type * as Complementary from './complementary';
import { QuotePage } from './QuotePage';
import { QuotesPage } from './QuotesPage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/settings/api', async (importOriginal) => ({
  ...(await importOriginal<typeof SettingsApi>()),
  fetchSettings: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotesApi>()),
  fetchQuote: vi.fn(),
  fetchQuotes: vi.fn(),
  fetchQuoteRoadside: vi.fn().mockResolvedValue(null),
  abandonQuote: vi.fn(),
  restoreQuote: vi.fn(),
}));
vi.mock('./complementary', async (importOriginal) => ({
  ...(await importOriginal<typeof Complementary>()),
  useQuoteComplement: () => ({ data: null }),
}));
vi.mock('@/features/repair-orders/PreQuoteWorkCard', () => ({
  PreQuoteWorkCard: () => <p>Travaux avant devis</p>,
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const quote = (overrides: Partial<QuoteOverview> = {}) =>
  ({
    id: 'q1',
    number: 'D05001',
    status: 'accepted',
    repair_order_id: 'ro1',
    repair_order_number: 'OR00001',
    merged_into_repair_order_id: null,
    resulting_repair_order_id: null,
    client_name: 'Transports Martin',
    plate: 'GH-512-RT',
    vehicle_type: 'pl',
    valid_until: null,
    created_at: '2026-09-27T10:00:00Z',
    accepted_at: '2026-09-28T10:00:00Z',
    order_created: false,
    total_ttc: 324,
    abandoned_at: null,
    abandoned_by_name: null,
    abandon_reason: null,
    ...overrides,
  }) as QuoteOverview;

const abandoned = (overrides: Partial<QuoteOverview> = {}) =>
  quote({
    abandoned_at: '2026-10-02T10:00:00Z',
    abandoned_by_name: 'Sofia',
    abandon_reason: 'Véhicule vendu',
    ...overrides,
  });

function renderQuote(value: QuoteOverview, role: 'direction' | 'reception' = 'reception') {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: 'u1',
    email: 'compte@test.fr',
    full_name: 'Compte',
    role,
    roles: [role],
    home_role: null,
    is_active: true,
    created_at: '',
    updated_at: '',
  });
  vi.mocked(fetchQuote).mockResolvedValue({
    quote: value,
    lines: [],
    laborRate: 90,
    clientDiscount: 0,
  });
  return renderRoutes([{ path: '/devis/:id', element: <QuotePage /> }], {
    initialPath: '/devis/q1',
    auth: { session: fakeSession() },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchSettings).mockResolvedValue({
    company: { default_vat_rate: 20, email: 'atelier@test.fr' },
  } as Settings);
});

describe('abandon d’un devis', () => {
  it('devis accepté : la raison est obligatoire', async () => {
    renderQuote(quote());
    await userEvent.click(await screen.findByRole('button', { name: 'Abandonner le devis' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Abandonner le devis D05001 ?' }));
    const submit = dialog.getByRole('button', { name: 'Abandonner le devis' });
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByLabelText('Raison (obligatoire)'), '   ');
    expect(submit).toBeDisabled();
    await userEvent.type(dialog.getByLabelText('Raison (obligatoire)'), 'Véhicule vendu');
    await userEvent.click(submit);
    expect(abandonQuote).toHaveBeenCalledExactlyOnceWith('q1', expect.stringContaining('Véhicule vendu'));
  });

  it('brouillon sans numéro : il se supprime, il ne s’abandonne pas', async () => {
    renderQuote(quote({ number: null, status: 'in_progress', accepted_at: null }));
    expect(await screen.findByRole('button', { name: 'Supprimer le devis' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Abandonner le devis' })).toBeNull();
  });

  it('devis abandonné : raison affichée, plus aucune action sauf pour la direction', async () => {
    const { unmount } = renderQuote(abandoned());
    const note = await screen.findByRole('note');
    expect(note).toHaveTextContent('Devis abandonné le 02/10/2026 par Sofia');
    expect(note).toHaveTextContent('Raison : Véhicule vendu');
    expect(screen.queryByText(/accepté par le client/)).toBeNull();
    expect(screen.queryByText('Travaux avant devis')).toBeNull();
    for (const name of [/Créer l’OR/, /Transformer/, 'Abandonner le devis', 'Rétablir le devis']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.getByRole('button', { name: 'Générer le PDF' })).toBeInTheDocument();
    unmount();

    renderQuote(abandoned(), 'direction');
    await userEvent.click(await screen.findByRole('button', { name: 'Rétablir le devis' }));
    expect(screen.getByText(/il redevient « Accepté »/)).toBeInTheDocument();
    expect(restoreQuote).toHaveBeenCalledWith('q1');
  });

  it('devis envoyé puis abandonné : plus d’envoi au client', async () => {
    renderQuote(abandoned({ status: 'sent', accepted_at: null }));
    await screen.findByRole('note');
    expect(screen.queryByText(/le client signe en ligne/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Envoyer|borne/i })).toBeNull();
  });

  it('liste : hors de « Tous », raison et date dans « Abandonnés »', async () => {
    vi.mocked(fetchQuotes).mockResolvedValue([
      quote({ id: 'q2', number: 'D05002' }),
      abandoned({ id: 'q3', number: 'D05003' }),
    ]);
    renderRoutes([{ path: '/devis', element: <QuotesPage /> }], { initialPath: '/devis' });
    expect((await screen.findAllByText('D05002')).length).toBeGreaterThan(0);
    expect(screen.queryByText('D05003')).toBeNull();
    expect(screen.queryByText('Véhicule vendu')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Abandonnés/ }));
    expect(screen.queryByText('D05002')).toBeNull();
    expect(screen.getByText('D05003')).toBeInTheDocument();
    expect(screen.getByText(/Véhicule vendu/)).toBeInTheDocument();
    expect(screen.getByText(/02\/10\/2026/)).toBeInTheDocument();
  });
});
