import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { fetchPeriodDocuments, fetchPeriodStatistics, type PeriodStatistics } from './api';
import { StatisticsPage } from './StatisticsPage';
import { comparisonRange, evolution, shiftDay, viewLabel, viewRange } from './statistics-period';

vi.mock('./api', () => ({
  fetchPeriodStatistics: vi.fn(),
  fetchLaborRevenue: vi.fn().mockResolvedValue([]),
  fetchPeriodDocuments: vi.fn(),
}));
// Vendredi 11 décembre 2026
vi.mock('@/features/repair-orders/schemas', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  todayIso: () => '2026-12-11',
}));

const row = (bucket: string, total: number): PeriodStatistics => ({
  bucket,
  invoice_count: total > 0 ? 1 : 0,
  labor_ht: total,
  parts_ht: 0,
  parking_ht: 0,
  rental_ht: 0,
  vehicle_sale_ht: 0,
  parts_margin_ht: 0,
  workshop_count: 0,
  parking_count: 0,
  rental_count: 0,
  vehicle_sale_count: 0,
  credit_notes_ht: 0,
  total_ht: total,
});

const setup = (search = '') =>
  renderRoutes([{ path: '/pilotage/statistiques', element: <StatisticsPage /> }], {
    initialPath: `/pilotage/statistiques${search}`,
  });

describe('période des statistiques', () => {
  it('jour, semaine du lundi au dimanche, mois et année entiers', () => {
    expect(viewRange('jour', '2026-12-31')).toEqual({ from: '2026-12-31', to: '2027-01-01' });
    expect(viewRange('semaine', '2026-12-13')).toEqual({ from: '2026-12-07', to: '2026-12-14' });
    expect(viewRange('mois', '2026-12-11')).toEqual({ from: '2026-12-01', to: '2027-01-01' });
    expect(viewRange('annee', '2026-12-11')).toEqual({ from: '2026-01-01', to: '2027-01-01' });
  });

  it('remonte et avance d’une période, même en fin de mois ou d’année', () => {
    expect(shiftDay('jour', '2026-03-01', -1)).toBe('2026-02-28');
    expect(shiftDay('semaine', '2026-12-11', -1)).toBe('2026-11-30');
    expect(shiftDay('mois', '2026-03-31', -1)).toBe('2026-02-01');
    expect(shiftDay('annee', '2026-12-11', -1)).toBe('2025-01-01');
    expect(shiftDay('mois', '2026-11-15', 1)).toBe('2026-12-01');
  });

  it('compare au même point de la période précédente', () => {
    const today = '2026-12-11';
    // En cours : arrêtée au même jour
    expect(comparisonRange('mois', today, today)).toEqual({ from: '2026-11-01', to: '2026-11-12' });
    expect(comparisonRange('semaine', today, today)).toEqual({ from: '2026-11-30', to: '2026-12-05' });
    expect(comparisonRange('annee', today, today)).toEqual({ from: '2025-01-01', to: '2025-12-12' });
    // Terminée : la précédente en entier
    expect(comparisonRange('mois', '2026-11-05', today)).toEqual({ from: '2026-10-01', to: '2026-11-01' });
    // Mars au 30 : février s'arrête à sa fin
    expect(comparisonRange('mois', '2026-03-30', '2026-03-30')).toEqual({
      from: '2026-02-01',
      to: '2026-03-01',
    });
    // Un jour : le même jour de la semaine d'avant
    expect(comparisonRange('jour', today, today)).toEqual({ from: '2026-12-04', to: '2026-12-05' });
    expect(comparisonRange('annee', '2028-02-29', '2028-02-29')).toEqual({
      from: '2027-01-01',
      to: '2027-03-01',
    });
  });

  it('libellés et évolution', () => {
    expect(viewLabel('mois', '2026-12-11')).toBe('décembre 2026');
    expect(viewLabel('annee', '2025-01-01')).toBe('2025');
    expect(viewLabel('jour', '2026-12-11')).toBe('vendredi 11 décembre 2026');
    expect(evolution(106, 100)).toBe(6);
    expect(evolution(50, 0)).toBeNull();
  });
});

describe('écran des statistiques', () => {
  beforeEach(() => {
    vi.mocked(fetchPeriodDocuments).mockReset().mockResolvedValue([]);
    vi.mocked(fetchPeriodStatistics)
      .mockReset()
      .mockImplementation((range) =>
        Promise.resolve([row(range.from, range.from === '2026-12-01' ? 1060 : 1000)]),
      );
  });

  it('s’ouvre sur le mois en cours, sans aller dans le futur', async () => {
    setup();
    expect(await screen.findByText('CA HT · décembre 2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mois' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Période suivante' })).toBeDisabled();
    expect(screen.getByText(/^\+6 % par rapport à la période/)).toBeInTheDocument();
    expect(fetchPeriodStatistics).toHaveBeenCalledWith({ from: '2026-12-01', to: '2027-01-01' }, 'day');
  });

  it('mois précédent, puis retour au mois en cours', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Période précédente' }));
    expect(await screen.findByText('CA HT · novembre 2026')).toBeInTheDocument();
    expect(fetchPeriodStatistics).toHaveBeenCalledWith({ from: '2026-11-01', to: '2026-12-01' }, 'day');
    await userEvent.click(screen.getByRole('button', { name: 'Ce mois-ci' }));
    expect(await screen.findByText('CA HT · décembre 2026')).toBeInTheDocument();
  });

  it('année dernière : une barre par mois', async () => {
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Année' }));
    await userEvent.click(screen.getByRole('button', { name: 'Période précédente' }));
    expect(
      await screen.findByRole('figure', { name: 'Chiffre d’affaires HT par mois · 2025' }),
    ).toBeInTheDocument();
    expect(fetchPeriodStatistics).toHaveBeenCalledWith({ from: '2025-01-01', to: '2026-01-01' }, 'month');
  });

  it('jour : les factures et avoirs, sans graphique', async () => {
    vi.mocked(fetchPeriodDocuments).mockResolvedValue([
      {
        invoice_id: 'i1',
        number: 'F12061',
        is_credit_note: false,
        client_name: 'SNT',
        labor_ht: 310,
        parts_ht: 460,
        parking_ht: 0,
        rental_ht: 0,
        vehicle_sale_ht: 0,
        parts_margin_ht: 130,
        total_ht: 770,
      },
      {
        invoice_id: 'i2',
        number: 'A00012',
        is_credit_note: true,
        client_name: null,
        labor_ht: 0,
        parts_ht: 0,
        parking_ht: 0,
        rental_ht: 0,
        vehicle_sale_ht: 0,
        parts_margin_ht: 0,
        total_ht: -40,
      },
    ]);
    setup('?vue=jour&jour=2026-12-10');
    const table = await screen.findByRole('region', { name: 'Factures du jour' });
    expect(within(table).getByRole('link', { name: 'F12061' })).toHaveAttribute('href', '/factures/i1');
    expect(within(table).getByRole('link', { name: 'Avoir A00012' })).toBeInTheDocument();
    expect(screen.queryByRole('figure')).toBeNull();
    expect(screen.getByRole('button', { name: 'Aujourd’hui' })).toBeInTheDocument();
  });

  it('date à venir dans l’adresse : ramenée à aujourd’hui', async () => {
    setup('?vue=mois&jour=2027-05-01');
    expect(await screen.findByText('CA HT · décembre 2026')).toBeInTheDocument();
  });
});
