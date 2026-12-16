import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { downloadFile } from '@/lib/csv';
import type * as Csv from '@/lib/csv';
import { renderRoutes } from '@/test/render';
import { fetchTimesheet, type TimesheetData } from './api';
import type * as AttendanceApi from './api';
import {
  computeTimesheet,
  formatLeaveBalance,
  isoWeekKey,
  monthDays,
  TIMESHEET_CSV_HEADERS,
  timesheetCsvRows,
} from './timesheet';
import { TimesheetPage } from './TimesheetPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof AttendanceApi>()),
  fetchTimesheet: vi.fn(),
}));
vi.mock('@/lib/csv', async (importOriginal) => ({
  ...(await importOriginal<typeof Csv>()),
  downloadFile: vi.fn(),
}));

const row = (work_date: string, overrides: Partial<TimesheetData['days'][number]> = {}) => ({
  technician_id: 't1',
  work_date,
  worked_seconds: 8 * 3600,
  overtime_seconds: 0,
  late_minutes: 0,
  anomalies: 0,
  ...overrides,
});

const DATA: TimesheetData = {
  technicians: [
    { id: 't1', display_name: 'Alice' },
    { id: 't2', display_name: 'Bruno' },
  ],
  days: [
    row('2026-10-01'),
    row('2026-10-02', { overtime_seconds: 1800, late_minutes: 20 }),
    row('2026-10-05', { worked_seconds: 4 * 3600, anomalies: 1 }),
    row('2026-10-05', { technician_id: 't2', worked_seconds: 3600 }),
  ],
  // Du samedi 10 au lundi 12 : 2 jours (dimanche non compté)
  leaves: [{ technician_id: 't1', starts_on: '2026-10-10', ends_on: '2026-10-12' }],
  schedule: [],
  leaveBalances: {},
};

describe('relevé : calculs', () => {
  it('semaines ISO et jours du mois', () => {
    expect(isoWeekKey('2026-10-01')).toBe('2026-S40');
    expect(isoWeekKey('2026-10-05')).toBe('2026-S41');
    expect(isoWeekKey('2027-01-01')).toBe('2026-S53');
    expect(monthDays('2026-02')).toHaveLength(28);
    expect(monthDays('2026-10').at(-1)).toBe('2026-10-31');
  });

  it('heures par semaine et totaux du mois', () => {
    const { weeks, total } = computeTimesheet('t1', '2026-10', DATA.days, DATA.leaves);
    expect(weeks.slice(0, 2)).toEqual([
      { week: '2026-S40', seconds: 16 * 3600, overtimeSeconds: 1800 },
      { week: '2026-S41', seconds: 4 * 3600, overtimeSeconds: 0 },
    ]);
    expect(weeks.map((week) => week.week)).toEqual([
      '2026-S40',
      '2026-S41',
      '2026-S42',
      '2026-S43',
      '2026-S44',
    ]);
    expect(total).toEqual({
      seconds: 20 * 3600,
      overtimeSeconds: 1800,
      daysWorked: 3,
      lates: 1,
      lateMinutes: 20,
      absenceDays: 2,
      unexcusedDays: 0,
      anomalies: 1,
    });
  });

  it('absence : seulement un jour qui aurait été travaillé, et une journée entière', () => {
    const plan = (day: string, scheduled: boolean, clock_required = true) => ({
      technician_id: 't1',
      day,
      scheduled,
      clock_required,
    });
    const { total } = computeTimesheet(
      't1',
      '2026-11',
      [row('2026-11-13')],
      [
        // Du mardi 10 au jeudi 12 : le 11 novembre est férié
        { technician_id: 't1', starts_on: '2026-11-10', ends_on: '2026-11-12', start_time: null },
        // Rendez-vous d'une heure, la personne a badgé
        { technician_id: 't1', starts_on: '2026-11-13', ends_on: '2026-11-13', start_time: '09:00:00' },
      ],
      [
        // Avant le premier badgeage : rien
        plan('2026-11-09', true, false),
        plan('2026-11-10', true),
        plan('2026-11-11', false),
        plan('2026-11-12', true),
        plan('2026-11-13', true),
        // Jour travaillé sans badgeage ni congé
        plan('2026-11-16', true),
      ],
      '2026-11-20',
    );
    expect(total.absenceDays).toBe(3);
    expect(total.unexcusedDays).toBe(1);
  });

  it('CSV de paie : une ligne par semaine puis le total', () => {
    const rows = timesheetCsvRows('2026-10', [
      { name: 'Alice', timesheet: computeTimesheet('t1', '2026-10', DATA.days, DATA.leaves) },
    ]);
    expect(rows[0]).toEqual(['2026-10', 'Alice', '2026-S40', 16, 0.5, '', '', '', '', '', '']);
    expect(rows.at(-1)).toEqual(['2026-10', 'Alice', 'TOTAL MOIS', 20, 0.5, '3', '1', '20', '2', '1', '']);
  });
});

describe('relevé : écran', () => {
  it('résumé par technicien, semaines, export CSV', async () => {
    vi.mocked(fetchTimesheet).mockResolvedValue(DATA);
    renderRoutes([{ path: '/pointages/releve', element: <TimesheetPage /> }], {
      initialPath: '/pointages/releve?mois=2026-10',
    });
    const alice = await screen.findByRole('row', { name: 'Alice' });
    expect(fetchTimesheet).toHaveBeenCalledWith('2026-10');
    expect(alice).toHaveTextContent('ALAlice1 oubli de badge320h000h301 retard (20 min)2 j');
    const weeks = screen.getByRole('article', { name: 'Semaines de Alice' });
    expect(within(weeks).getAllByRole('row')[1]).toHaveTextContent('2026-S4016h000h30');
    expect(screen.getByRole('row', { name: 'Bruno' })).toHaveTextContent('BRBruno11h000h00--');

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV (paie)' }));
    const [content, fileName] = vi.mocked(downloadFile).mock.calls[0] ?? [];
    expect(fileName).toBe('releve_heures_2026-10.csv');
    expect(content).toContain('Mois;Technicien;Semaine;Heures travaillées;Heures sup. après 18h30');
    expect(content).toContain('2026-10;Alice;TOTAL MOIS;20,00;0,50;3;1;20;2;1');
  });
});

describe('relevé : solde de congés', () => {
  it('CSV : solde de congés au dernier jour du mois sur la ligne du total, vide sans solde saisi', () => {
    const sheet = computeTimesheet('t1', '2026-10', DATA.days, DATA.leaves);
    const rows = timesheetCsvRows('2026-10', [
      { name: 'Alice', timesheet: sheet, leaveBalance: 7.75 },
      { name: 'Bruno', timesheet: sheet, leaveBalance: null },
      { name: 'Camille', timesheet: sheet, leaveBalance: -1.5 },
    ]);
    expect(TIMESHEET_CSV_HEADERS.at(-1)).toBe('Solde de congés (j)');
    const totals = rows.filter((row) => row[2] === 'TOTAL MOIS');
    expect(totals.map((row) => [row[1], row.at(-1)])).toEqual([
      ['Alice', '7,75'],
      ['Bruno', ''],
      ['Camille', '-1,5'],
    ]);
    expect(rows.filter((row) => row[2] !== 'TOTAL MOIS').every((row) => row.at(-1) === '')).toBe(true);
    expect(formatLeaveBalance(12)).toBe('12');
  });

  it('écran et export : colonne « Solde congés »', async () => {
    vi.mocked(fetchTimesheet).mockResolvedValue({ ...DATA, leaveBalances: { t1: 7.75, t2: -1 } });
    vi.mocked(downloadFile).mockClear();
    renderRoutes([{ path: '/pointages/releve', element: <TimesheetPage /> }], {
      initialPath: '/pointages/releve?mois=2026-10',
    });
    const alice = await screen.findByRole('row', { name: 'Alice' });
    expect(screen.getByRole('columnheader', { name: 'Solde congés' })).toBeInTheDocument();
    expect(within(alice).getAllByRole('cell')[6]).toHaveTextContent('7,75 j');
    const bruno = within(screen.getByRole('row', { name: 'Bruno' })).getAllByRole('cell')[6];
    expect(bruno).toHaveTextContent('-1 j');
    expect(bruno).toHaveClass('text-destructive');

    await userEvent.click(screen.getByRole('button', { name: 'Export CSV (paie)' }));
    const [content] = vi.mocked(downloadFile).mock.calls[0] ?? [];
    expect(content).toContain('Oublis de badge;Solde de congés (j)');
    expect(content).toContain('2026-10;Alice;TOTAL MOIS;20,00;0,50;3;1;20;2;1;7,75');
  });

  it('sans solde saisi : tiret à l’écran, cellule vide dans l’export', async () => {
    vi.mocked(fetchTimesheet).mockResolvedValue(DATA);
    vi.mocked(downloadFile).mockClear();
    renderRoutes([{ path: '/pointages/releve', element: <TimesheetPage /> }], {
      initialPath: '/pointages/releve?mois=2026-10',
    });
    const alice = await screen.findByRole('row', { name: 'Alice' });
    expect(within(alice).getAllByRole('cell')[6]).toHaveTextContent(/^-$/);
    await userEvent.click(screen.getByRole('button', { name: 'Export CSV (paie)' }));
    const [content] = vi.mocked(downloadFile).mock.calls[0] ?? [];
    expect(content).toContain('2026-10;Alice;TOTAL MOIS;20,00;0,50;3;1;20;2;1;');
  });
});
