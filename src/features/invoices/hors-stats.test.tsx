import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { scoreTechnicians } from '@/features/reporting/analysis';
import { renderRoutes } from '@/test/render';
import { fetchStatsChange, setInvoiceStatsExcluded, type InvoiceOverview } from './api';
import type * as InvoicesApi from './api';
import { InvoiceStatsCard } from './InvoiceStatsCard';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof InvoicesApi>()),
  setInvoiceStatsExcluded: vi.fn().mockResolvedValue(undefined),
  fetchStatsChange: vi.fn(),
}));

const invoice = (overrides: Partial<InvoiceOverview> = {}) =>
  ({ id: 'i1', number: 'F12043', status: 'issued', stats_excluded: false, ...overrides }) as InvoiceOverview;
const renderCard = (value: InvoiceOverview) =>
  renderRoutes([{ path: '/', element: <InvoiceStatsCard invoice={value} /> }], { initialPath: '/' });

beforeEach(() => {
  vi.mocked(setInvoiceStatsExcluded).mockClear();
  vi.mocked(fetchStatsChange).mockResolvedValue({
    reason: 'Facture de formation',
    changed_at: '2026-12-10T13:32:00Z',
    changer: { full_name: 'Direction RTS' },
  });
});

describe('facture hors statistiques', () => {
  it('confirmation avec motif avant de sortir la facture', async () => {
    renderCard(invoice());
    await userEvent.click(await screen.findByRole('button', { name: 'Ne pas compter dans les stats' }));
    const dialog = screen.getByRole('dialog', { name: /Ne pas compter la facture F12043/ });
    expect(setInvoiceStatsExcluded).not.toHaveBeenCalled();
    await userEvent.type(within(dialog).getByLabelText('Motif (facultatif)'), ' Formation ');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ne pas compter' }));
    await waitFor(() => expect(setInvoiceStatsExcluded).toHaveBeenCalledWith('i1', true, 'Formation'));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('annuler ne change rien', async () => {
    renderCard(invoice());
    await userEvent.click(await screen.findByRole('button', { name: 'Ne pas compter dans les stats' }));
    await userEvent.click(screen.getByRole('button', { name: 'Annuler' }));
    expect(setInvoiceStatsExcluded).not.toHaveBeenCalled();
  });

  it('brouillon : le bouton y est aussi', async () => {
    renderCard(invoice({ number: null, status: 'draft' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Ne pas compter dans les stats' }));
    expect(screen.getByRole('dialog', { name: /Ne pas compter cette facture/ })).toBeInTheDocument();
  });

  it('facture sortie : pastille, auteur, motif, et remise', async () => {
    renderCard(invoice({ stats_excluded: true }));
    expect(await screen.findByText('Hors stats')).toBeInTheDocument();
    expect(await screen.findByText(/Sortie des statistiques.*Direction RTS/)).toBeInTheDocument();
    expect(screen.getByText('Motif : Facture de formation')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Remettre dans les stats' }));
    await waitFor(() => expect(setInvoiceStatsExcluded).toHaveBeenCalledWith('i1', false, null));
  });

  it('occupation : les heures hors statistiques sont aussi retirées de la présence', () => {
    const row = {
      technician_id: 't1',
      name: 'Alice',
      color: null,
      labor_ht: 0,
      sales_margin_ht: 0,
      sav_count: 0,
      sav_hours: 0,
      sav_cost_ht: 0,
      ro_count: 0,
      billed_hours: 0,
      worked_hours: 6,
      presence_hours: 8,
      estimate_deviation_percent: null,
      average_lead_days: null,
    };
    expect(scoreTechnicians([row])[0]?.occupancy).toBe(75);
    expect(scoreTechnicians([{ ...row, excluded_hours: 2 }])[0]?.occupancy).toBe(100);
  });
});
