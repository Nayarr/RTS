import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import { fetchLeavePeople, fetchLeaveRequests, fetchUnexcusedAbsences, type LeaveRequest } from './api';
import type * as LeaveApi from './api';
import { unexcusedAbsences } from './domain';
import { LeavePage } from './LeavePage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof LeaveApi>()),
  fetchLeavePeople: vi.fn(),
  fetchLeaveRequests: vi.fn(),
  fetchUnexcusedAbsences: vi.fn(),
}));
vi.mock('./balance', () => ({
  fetchLeaveBalances: vi.fn().mockResolvedValue([]),
  fetchLeaveLedger: vi.fn().mockResolvedValue([]),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const plan = (day: string, scheduled = true) => ({
  technician_id: 'n1',
  day,
  scheduled,
  clock_required: true,
});

describe('absences non justifiées : calcul', () => {
  const past = (day: string) => day < '2026-12-17';

  it('regroupe les jours manqués de suite, repos compris, et coupe sur un jour badgé ou en congé', () => {
    const schedule = [
      plan('2026-12-10'),
      plan('2026-12-11'),
      plan('2026-12-12'),
      plan('2026-12-13', false),
      plan('2026-12-14'),
      plan('2026-12-15'),
      plan('2026-12-16'),
    ];
    const badged = [{ technician_id: 'n1', work_date: '2026-12-15' }];
    const leaves = [{ technician_id: 'n1', starts_on: '2026-12-10', ends_on: '2026-12-10' }];
    expect(unexcusedAbsences(schedule, badged, leaves, past)).toEqual([
      { technician_id: 'n1', starts_on: '2026-12-11', ends_on: '2026-12-14', days: 3 },
      { technician_id: 'n1', starts_on: '2026-12-16', ends_on: '2026-12-16', days: 1 },
    ]);
  });

  it('ignore une fiche qui ne badge pas et les jours pas encore manqués', () => {
    const schedule = [{ ...plan('2026-12-16'), clock_required: false }, plan('2026-12-17')];
    expect(unexcusedAbsences(schedule, [], [], past)).toEqual([]);
  });
});

describe('absences non justifiées : liste « Passées »', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-17T10:00:00+01:00'));
    vi.mocked(fetchLeavePeople).mockResolvedValue([{ id: 'n1', display_name: 'Nicolas' }]);
    vi.mocked(fetchLeaveRequests).mockResolvedValue([
      {
        id: 'l1',
        technician_id: 'n1',
        technician_name: 'Nicolas',
        leave_type: 'paid_leave',
        status: 'approved',
        starts_on: '2026-12-08',
        ends_on: '2026-12-08',
        start_time: null,
        end_time: null,
        comment: '',
        is_deleted: false,
      } as unknown as LeaveRequest,
    ]);
    vi.mocked(fetchUnexcusedAbsences).mockResolvedValue([
      {
        technician_id: 'n1',
        technician_name: 'Nicolas',
        starts_on: '2026-12-16',
        ends_on: '2026-12-16',
        days: 1,
      },
    ]);
  });
  afterEach(() => vi.useRealTimers());

  it('montre le jour sans badgeage avec un badge rouge « Non justifiée », sans suppression', async () => {
    renderRoutes([{ path: '/pointages/conges', element: <LeavePage /> }], {
      initialPath: '/pointages/conges',
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Passées' }));
    const rows = within(screen.getByRole('region', { name: 'Historique' }))
      .getAllByRole('row')
      .slice(1);
    expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
      'Nicolas · Absence non justifiée',
      'Nicolas · Congés payés',
    ]);
    const row = rows[0]!;
    expect(row).toHaveTextContent('le 16/12/2026');
    expect(row).toHaveTextContent('Aucun badgeage');
    expect(within(row).getByText('Non justifiée')).toHaveClass('badge', 's-bad');
    expect(within(row).queryByRole('button', { name: 'Supprimer' })).toBeNull();
  });
});
