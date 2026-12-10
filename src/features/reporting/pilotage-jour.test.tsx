import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addDays } from '@/features/planning/domain';
import { todayIso } from '@/features/repair-orders/schemas';
import { renderRoutes } from '@/test/render';
import { periodRange } from './analysis';
import { fetchProfitability, fetchTechnicianPerformance, type TechnicianPerformanceRow } from './api';
import { PerformancePage } from './PerformancePage';
import { ProfitabilityPage } from './ProfitabilityPage';
import { isIsoDay } from './use-period';

vi.mock('./api', () => ({
  fetchProfitability: vi.fn(),
  fetchTechnicianPerformance: vi.fn(),
  fetchTechnicianSalaries: vi.fn().mockResolvedValue([]),
}));

const tech: TechnicianPerformanceRow = {
  technician_id: 't1',
  name: 'Alice',
  color: '#137017',
  labor_ht: 540,
  sales_margin_ht: 86,
  sav_count: 0,
  sav_hours: 0,
  sav_cost_ht: 0,
  ro_count: 3,
  billed_hours: 6,
  worked_hours: 6.8,
  presence_hours: 8,
  estimate_deviation_percent: null,
  average_lead_days: null,
};

const today = todayIso();
const yesterday = addDays(today, -1);

const renderPerformance = (path: string) =>
  renderRoutes([{ path: '/pilotage/performance', element: <PerformancePage /> }], { initialPath: path });

beforeEach(() => {
  vi.mocked(fetchTechnicianPerformance).mockReset().mockResolvedValue([tech]);
  vi.mocked(fetchProfitability).mockReset().mockResolvedValue([]);
});

describe('pilotage : vue « Jour »', () => {
  it('un jour va de minuit (inclus) au lendemain (exclu)', () => {
    expect(periodRange('jour', '2026-11-29', '2026-11-27')).toEqual({ from: '2026-11-27', to: '2026-11-28' });
    expect(periodRange('jour', '2026-12-31')).toEqual({ from: '2026-12-31', to: '2027-01-01' });
    expect(periodRange('jour', '2027-03-28', '2027-03-28')).toEqual({ from: '2027-03-28', to: '2027-03-29' });
  });

  it('jour de l’adresse : date réelle seulement', () => {
    expect(isIsoDay('2026-11-27')).toBe(true);
    expect(isIsoDay('2026-02-31')).toBe(false);
    expect(isIsoDay('27/11/2026')).toBe(false);
    expect(isIsoDay(null)).toBe(false);
  });

  it('Performance : jour de l’adresse demandé, heures badgées et présence affichées', async () => {
    renderPerformance(`/pilotage/performance?periode=jour&jour=${yesterday}`);
    const card = await screen.findByRole('article', { name: 'Alice' });
    expect(fetchTechnicianPerformance).toHaveBeenLastCalledWith({ from: yesterday, to: today });
    expect(screen.getByRole('button', { name: 'Jour' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Jour')).toHaveValue(yesterday);
    expect(card).toHaveTextContent('Heures badgées6,8 h');
    expect(card).toHaveTextContent('Présence8 h');
  });

  it('jour suivant impossible après aujourd’hui ; jour futur ou faux ramené à aujourd’hui', async () => {
    renderPerformance(`/pilotage/performance?periode=jour&jour=${addDays(today, 3)}`);
    await screen.findByRole('article', { name: 'Alice' });
    expect(screen.getByLabelText('Jour')).toHaveValue(today);
    expect(screen.getByRole('button', { name: 'Jour suivant' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Aujourd’hui' })).toBeNull();
    expect(fetchTechnicianPerformance).toHaveBeenLastCalledWith({ from: today, to: addDays(today, 1) });
  });

  it('veille puis « Aujourd’hui » : le jour suit dans l’adresse', async () => {
    const { router } = renderPerformance('/pilotage/performance?periode=jour');
    await screen.findByRole('article', { name: 'Alice' });
    await userEvent.click(screen.getByRole('button', { name: 'Jour précédent' }));
    await waitFor(() => expect(router.state.location.search).toBe(`?periode=jour&jour=${yesterday}`));
    expect(fetchTechnicianPerformance).toHaveBeenLastCalledWith({ from: yesterday, to: today });
    await userEvent.click(screen.getByRole('button', { name: 'Aujourd’hui' }));
    await waitFor(() => expect(router.state.location.search).toBe('?periode=jour'));
  });

  it('autres périodes : ni sélecteur de jour, ni heures badgées et présence', async () => {
    renderPerformance('/pilotage/performance?periode=mois');
    const card = await screen.findByRole('article', { name: 'Alice' });
    expect(screen.queryByRole('group', { name: 'Jour affiché' })).toBeNull();
    expect(card).not.toHaveTextContent('Présence');
    expect(card).not.toHaveTextContent('Heures badgées');
  });

  it('Rentabilité : même filtre « Jour »', async () => {
    renderRoutes([{ path: '/pilotage/rentabilite', element: <ProfitabilityPage /> }], {
      initialPath: `/pilotage/rentabilite?periode=jour&jour=${yesterday}`,
    });
    expect(await screen.findByText('Aucune facture sur la période.')).toBeInTheDocument();
    expect(fetchProfitability).toHaveBeenLastCalledWith({ from: yesterday, to: today });
    expect(screen.getByRole('group', { name: 'Jour affiché' })).toBeInTheDocument();
  });
});
