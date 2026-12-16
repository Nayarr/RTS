import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RepairOrderOverview, RoLine } from '@/features/repair-orders/api';
import { fakeSession, renderRoutes } from '@/test/render';
import type { QuoteLine, QuoteOverview } from './api';
import {
  createComplementaryQuote,
  fetchComplementaryQuotes,
  recordComplementaryResponse,
  resumeWithoutClientApproval,
} from './complementary';
import type * as ComplementaryApi from './complementary';
import { ClientApprovalBanner, ComplementaryResponseDialog } from './ComplementaryQuote';

vi.mock('./complementary', async (importOriginal) => ({
  ...(await importOriginal<typeof ComplementaryApi>()),
  fetchComplementaryQuotes: vi.fn(),
  createComplementaryQuote: vi.fn(),
  resumeWithoutClientApproval: vi.fn(),
  recordComplementaryResponse: vi.fn(),
}));
vi.mock('@/features/files/StoredImage', () => ({ StoredImage: () => <span>photo</span> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const order = {
  id: 'ro1',
  number: 'OR00289',
  status: 'in_progress',
  technician_name: 'Alice',
  awaiting_approval_since: '2026-12-16T09:00:00Z',
} as RepairOrderOverview;
const requested = {
  id: 'l1',
  description: 'Flexible de frein AR gauche fissuré',
  estimated_hours: 1,
  approval_requested_at: '2026-12-16T09:00:00Z',
  approval_photo_file_id: 'f1',
} as RoLine;

beforeEach(() => {
  vi.mocked(fetchComplementaryQuotes).mockResolvedValue([]);
  vi.mocked(createComplementaryQuote).mockReset();
  vi.mocked(resumeWithoutClientApproval).mockReset();
  vi.mocked(recordComplementaryResponse).mockReset();
});

describe('devis complémentaire', () => {
  it('fiche OR en pause : « Devis complémentaire » ouvre le devis préparé', async () => {
    vi.mocked(createComplementaryQuote).mockResolvedValue('q9');
    const { router } = renderRoutes(
      [
        { path: '/or/:id', element: <ClientApprovalBanner order={order} lines={[requested]} /> },
        { path: '/devis/:id', element: <p>Page du devis</p> },
      ],
      { initialPath: '/or/ro1', auth: { session: fakeSession() } },
    );
    expect(await screen.findByText('Accord du client demandé : OR en pause')).toBeInTheDocument();
    expect(screen.getByText('Accord demandé')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Devis complémentaire/ }));
    expect(createComplementaryQuote).toHaveBeenCalledWith('ro1');
    await waitFor(() => expect(router.state.location.pathname).toBe('/devis/q9'));
  });

  it('« Reprendre sans ce travail » lève la pause après confirmation', async () => {
    vi.mocked(resumeWithoutClientApproval).mockResolvedValue(undefined);
    renderRoutes([{ path: '/', element: <ClientApprovalBanner order={order} lines={[requested]} /> }], {
      auth: { session: fakeSession() },
    });
    await userEvent.click(await screen.findByRole('button', { name: /Reprendre sans ce travail/ }));
    await userEvent.click(screen.getByRole('button', { name: 'Reprendre l’OR' }));
    await waitFor(() => expect(resumeWithoutClientApproval).toHaveBeenCalledWith('ro1'));
  });

  it('OR pas en pause : pas d’encadré', () => {
    renderRoutes(
      [
        {
          path: '/',
          element: <ClientApprovalBanner order={{ ...order, awaiting_approval_since: null }} lines={[]} />,
        },
      ],
      { auth: { session: fakeSession() } },
    );
    expect(screen.queryByText(/OR en pause/)).not.toBeInTheDocument();
  });

  it('réponse ligne par ligne : moyen, interlocuteur, décisions', async () => {
    vi.mocked(recordComplementaryResponse).mockResolvedValue(undefined);
    const lines = [
      { id: 'a', line_type: 'labor', description: 'Remplacement du flexible', unit_price: 90, quantity: 1 },
      { id: 'b', line_type: 'part', description: 'Flexible de frein AR', unit_price: 46, quantity: 1 },
    ].map((line) => ({ discount_percent: 0, ...line })) as QuoteLine[];
    const onClose = vi.fn();
    renderRoutes(
      [
        {
          path: '/',
          element: (
            <ComplementaryResponseDialog
              quote={{ id: 'q1', number: 'DV00049-1' } as QuoteOverview}
              lines={lines}
              repairOrderNumber="OR00289"
              onClose={onClose}
            />
          ),
        },
      ],
      { auth: { session: fakeSession() } },
    );
    const save = await screen.findByRole('button', { name: 'Enregistrer la réponse' });
    expect(save).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: /E-mail/ }));
    await userEvent.type(screen.getByLabelText('Qui a répondu'), 'M. Morel');
    await userEvent.click(screen.getAllByRole('button', { name: /Refusé/ })[1]!);
    expect(screen.getByText(/mentionnées sur la facture/)).toBeInTheDocument();
    await userEvent.click(save);
    await waitFor(() =>
      expect(recordComplementaryResponse).toHaveBeenCalledWith(
        'q1',
        expect.objectContaining({
          channel: 'email',
          respondedBy: 'M. Morel',
          decisions: { a: 'accepted', b: 'refused' },
        }),
      ),
    );
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
