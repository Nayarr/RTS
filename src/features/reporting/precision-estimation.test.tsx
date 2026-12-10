import { screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import type { TechnicianPerformanceRow } from './api';
import { fetchTechnicianPerformance } from './api';
import { scoreTechnicians } from './analysis';
import { PerformancePage } from './PerformancePage';

vi.mock('./api', () => ({
  fetchTechnicianPerformance: vi.fn(),
  fetchTechnicianSalaries: vi.fn().mockResolvedValue([]),
}));

const tech = (overrides: Partial<TechnicianPerformanceRow> = {}): TechnicianPerformanceRow => ({
  technician_id: 't1',
  name: 'Alice',
  color: '#137017',
  labor_ht: 1000,
  sales_margin_ht: 0,
  sav_count: 0,
  sav_hours: 0,
  sav_cost_ht: 0,
  ro_count: 4,
  billed_hours: 9,
  worked_hours: 10,
  presence_hours: 20,
  estimate_deviation_percent: 0,
  average_lead_days: 2.5,
  ...overrides,
});

const renderPerformance = async (rows: TechnicianPerformanceRow[]) => {
  vi.mocked(fetchTechnicianPerformance).mockResolvedValue(rows);
  renderRoutes([{ path: '/pilotage/performance', element: <PerformancePage /> }], {
    initialPath: '/pilotage/performance',
  });
  return screen.findByRole('article', { name: rows[0]?.name ?? '' });
};

describe('performance : précision des estimations', () => {
  beforeEach(() => vi.mocked(fetchTechnicianPerformance).mockReset());

  it('estimation exacte : 100 %', async () => {
    expect(await renderPerformance([tech()])).toHaveTextContent('Précision estim.100 %');
  });

  it('écart de 37,5 % : précision 63 % (arrondie), sans signe ±', async () => {
    const card = await renderPerformance([tech({ estimate_deviation_percent: 37.5 })]);
    expect(card).toHaveTextContent('Précision estim.63 %');
    expect(card).not.toHaveTextContent('±');
  });

  it('ancien écart au-delà de 100 % : précision ramenée à 0 %, jamais négative', async () => {
    expect(await renderPerformance([tech({ estimate_deviation_percent: 650 })])).toHaveTextContent(
      'Précision estim.0 %',
    );
  });

  it('sans OR facturé estimé : tiret', async () => {
    expect(await renderPerformance([tech({ estimate_deviation_percent: null })])).toHaveTextContent(
      'Précision estim.-',
    );
  });

  it('la note suit la précision affichée (15 % de la note)', () => {
    const [exact] = scoreTechnicians([tech({ estimate_deviation_percent: 0 })]);
    const [far] = scoreTechnicians([tech({ estimate_deviation_percent: 100 })]);
    expect((exact?.score ?? 0) - (far?.score ?? 0)).toBeCloseTo(15);
  });

  it('l’explication sous les cartes décrit le nouveau calcul', async () => {
    await renderPerformance([tech()]);
    expect(screen.getByText(/50 % quand l’un vaut le double de l’autre/)).toBeInTheDocument();
  });
});
