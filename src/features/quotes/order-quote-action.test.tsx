import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairOrderOverview } from '@/features/repair-orders/api';
import { fakeSession, renderRoutes } from '@/test/render';
import {
  buildQuoteFromRepairOrder,
  fetchQuoteNumber,
  fetchQuoteState,
  fetchRepairOrderQuotes,
  type QuoteOverview,
} from './api';
import type * as QuotesApi from './api';
import { OrderQuoteAction } from './OrderQuoteAction';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof QuotesApi>()),
  fetchQuoteNumber: vi.fn(),
  fetchQuoteState: vi.fn(),
  fetchRepairOrderQuotes: vi.fn(),
  buildQuoteFromRepairOrder: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ORIGIN = '00000000-0000-0000-0000-00000000d042';
const order = (overrides: Partial<RepairOrderOverview> = {}) =>
  ({ id: 'ro1', status: 'assigned', origin_quote_id: null, ...overrides }) as RepairOrderOverview;
const quote = (overrides: Partial<QuoteOverview> = {}) =>
  ({ id: 'q1', number: 'DV2026-0042', status: 'sent', order_created: false, ...overrides }) as QuoteOverview;

const render = (current: RepairOrderOverview, editable = true) =>
  renderRoutes(
    [
      {
        path: '/or/:id',
        element: (
          <section aria-label="Encadré">
            <OrderQuoteAction order={current} editable={editable} />
          </section>
        ),
      },
      { path: '/devis/:id', element: <p>Page du devis</p> },
    ],
    { initialPath: '/or/ro1', auth: { session: fakeSession() } },
  );

beforeEach(() => {
  vi.mocked(fetchRepairOrderQuotes).mockResolvedValue([]);
  vi.mocked(fetchQuoteNumber).mockReset();
  vi.mocked(fetchQuoteState).mockReset();
  vi.mocked(buildQuoteFromRepairOrder).mockReset();
});

describe('devis dans l’encadré de la fiche OR', () => {
  it('sans devis : « Préparer le devis » ouvre le devis préparé depuis l’OR', async () => {
    vi.mocked(buildQuoteFromRepairOrder).mockResolvedValue('q9');
    const { router } = render(order());
    await userEvent.click(await screen.findByRole('button', { name: /Préparer le devis/ }));
    expect(buildQuoteFromRepairOrder).toHaveBeenCalledWith('ro1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/devis/q9'));
  });

  it('OR facturé sans devis : pas de bouton', async () => {
    render(order({ status: 'invoiced' }), false);
    await waitFor(() => expect(fetchRepairOrderQuotes).toHaveBeenCalledWith('ro1'));
    expect(screen.queryByRole('button', { name: /devis/i })).toBeNull();
    expect(screen.queryByRole('link', { name: /Devis/ })).toBeNull();
  });

  it('devis de l’OR : « Devis DV… » vers le plus récent, avec son état', async () => {
    vi.mocked(fetchRepairOrderQuotes).mockResolvedValue([
      quote({ id: 'q0', number: 'DV2026-0040', status: 'refused' }),
      quote(),
    ]);
    render(order());
    const link = await screen.findByRole('link', { name: 'Devis DV2026-0042' });
    expect(link).toHaveAttribute('href', '/devis/q1');
    expect(screen.getByRole('region', { name: 'Encadré' })).toHaveTextContent('Envoyé');
    expect(screen.queryByRole('button', { name: /Préparer le devis/ })).toBeNull();
  });

  it('devis sans numéro : « Devis en préparation »', async () => {
    vi.mocked(fetchRepairOrderQuotes).mockResolvedValue([quote({ number: null, status: 'draft' })]);
    render(order());
    expect(await screen.findByRole('link', { name: 'Devis en préparation' })).toHaveAttribute(
      'href',
      '/devis/q1',
    );
  });

  it('OR créé depuis un devis : devis d’origine et son état (transformé en OR)', async () => {
    vi.mocked(fetchQuoteNumber).mockResolvedValue('DV2026-0042');
    vi.mocked(fetchQuoteState).mockResolvedValue({
      status: 'accepted',
      order_created: true,
      abandoned_at: null,
    });
    render(order({ origin_quote_id: ORIGIN }));
    expect(await screen.findByRole('link', { name: 'Devis DV2026-0042' })).toHaveAttribute(
      'href',
      `/devis/${ORIGIN}`,
    );
    expect(await screen.findByText('Transformé en OR')).toBeInTheDocument();
    expect(fetchQuoteState).toHaveBeenCalledWith(ORIGIN);
  });
});
