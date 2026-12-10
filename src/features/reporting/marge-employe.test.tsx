import { screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import {
  fetchTechnicianPerformance,
  fetchTechnicianSalaries,
  type TechnicianPerformanceRow,
  type TechnicianSalary,
} from './api';
import { PerformancePage } from './PerformancePage';

vi.mock('./api', () => ({ fetchTechnicianPerformance: vi.fn(), fetchTechnicianSalaries: vi.fn() }));

const tech: TechnicianPerformanceRow = {
  technician_id: 't1',
  name: 'Alice',
  color: '#137017',
  labor_ht: 9000,
  sales_margin_ht: 1200,
  sav_count: 1,
  sav_hours: 2,
  sav_cost_ht: 200,
  ro_count: 4,
  billed_hours: 9,
  worked_hours: 10,
  presence_hours: 20,
  estimate_deviation_percent: 0,
  average_lead_days: 2.5,
};
const salary = (overrides: Partial<TechnicianSalary> = {}): TechnicianSalary => ({
  technician_id: 't1',
  salary_cost: 3500,
  counted_from: '2026-12-01',
  complete: true,
  ...overrides,
});

const renderPage = (salaries: TechnicianSalary[]) => {
  vi.mocked(fetchTechnicianPerformance).mockResolvedValue([tech]);
  vi.mocked(fetchTechnicianSalaries).mockResolvedValue(salaries);
  renderRoutes([{ path: '/pilotage/performance', element: <PerformancePage /> }], {
    initialPath: '/pilotage/performance',
  });
  return screen.findByRole('article', { name: 'Alice' });
};

describe('marge par employé', () => {
  it('CA net − salaire = marge', async () => {
    const card = await renderPage([salary()]);
    const band = await within(card).findByLabelText('Marge');
    expect(band).toHaveTextContent(/CA net10\s000\s€−Salaire3\s500\s€=Marge6\s500\s€/);
    expect(within(band).getByText(/6\s500/)).toHaveClass('text-primary');
  });

  it('marge négative en rouge', async () => {
    const card = await renderPage([salary({ salary_cost: 12_000 })]);
    const band = await within(card).findByLabelText('Marge');
    expect(within(band).getByText(/-2\s000/)).toHaveClass('text-destructive');
  });

  it('salaire pas saisi : aucune marge affichée', async () => {
    const card = await renderPage([]);
    expect(await within(card).findByText(/salaire à saisir/)).toBeInTheDocument();
    expect(within(card).queryByLabelText('Marge')).not.toBeInTheDocument();
  });

  it('période commencée avant le premier salaire : signalée', async () => {
    const card = await renderPage([salary({ complete: false })]);
    expect(
      await within(card).findByText('Salaire compté à partir du 01/12/2026 seulement.'),
    ).toBeInTheDocument();
  });
});
