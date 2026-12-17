import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchActiveTechnicians } from '@/features/repair-orders/api';
import type * as RepairOrdersApi from '@/features/repair-orders/api';
import { renderRoutes } from '@/test/render';
import { fetchLeavePeople, fetchLeaveRequests, saveLeaveRequest, type LeaveRequest } from './api';
import type * as LeaveApi from './api';
import { LeavePage } from './LeavePage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof LeaveApi>()),
  // Absences non justifiées : calculées sur la base, vides ici
  fetchUnexcusedAbsences: vi.fn().mockResolvedValue([]),
  fetchLeavePeople: vi.fn(),
  fetchLeaveRequests: vi.fn(),
  saveLeaveRequest: vi.fn(),
}));
vi.mock('@/features/repair-orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof RepairOrdersApi>()),
  fetchActiveTechnicians: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const renderPage = () =>
  renderRoutes([{ path: '/pointages/conges', element: <LeavePage /> }], {
    initialPath: '/pointages/conges',
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-16T10:00:00+01:00'));
  // Toutes les fiches actives : technicien au planning, comptable et réception hors planning
  vi.mocked(fetchLeavePeople).mockResolvedValue([
    { id: 't1', display_name: 'Alice' },
    { id: 'c1', display_name: 'Nicolas' },
    { id: 'r1', display_name: 'RECEPTION' },
  ]);
  // La liste des techniciens au planning ne sert plus à ce module
  vi.mocked(fetchActiveTechnicians).mockResolvedValue([{ id: 't1', display_name: 'Alice', color: null }]);
  vi.mocked(saveLeaveRequest).mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('congés et absences : toutes les fiches actives', () => {
  it('le comptable et la réception reçoivent une absence saisie par la direction', async () => {
    vi.mocked(fetchLeaveRequests).mockResolvedValue([]);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une absence' }));
    const dialog = screen.getByRole('dialog', { name: 'Ajouter une absence' });
    const person = within(dialog).getByLabelText('Personne');
    expect(
      within(person)
        .getAllByRole('option')
        .map((option) => option.textContent),
    ).toEqual(['Alice', 'Nicolas', 'RECEPTION']);
    await userEvent.selectOptions(person, 'c1');
    await userEvent.clear(within(dialog).getByLabelText('Du'));
    await userEvent.type(within(dialog).getByLabelText('Du'), '2026-12-10');
    await userEvent.clear(within(dialog).getByLabelText('Au (inclus)'));
    await userEvent.type(within(dialog).getByLabelText('Au (inclus)'), '2026-12-10');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer l’absence' }));
    await waitFor(() =>
      expect(saveLeaveRequest).toHaveBeenCalledWith(
        expect.objectContaining({ technician_id: 'c1', starts_on: '2026-12-10', ends_on: '2026-12-10' }),
      ),
    );
    expect(fetchActiveTechnicians).not.toHaveBeenCalled();
  });

  it('colonne « Personne » dans la liste des absences', async () => {
    vi.mocked(fetchLeaveRequests).mockResolvedValue([
      {
        id: 'l1',
        technician_id: 'c1',
        technician_name: 'Nicolas',
        leave_type: 'paid_leave',
        starts_on: '2026-12-22',
        ends_on: '2026-12-23',
        comment: null,
        status: 'approved',
        is_deleted: false,
      } as LeaveRequest,
    ]);
    renderPage();
    const history = await screen.findByRole('region', { name: 'Historique' });
    expect(within(history).getByRole('columnheader', { name: 'Personne' })).toBeInTheDocument();
    expect(within(history).queryByRole('columnheader', { name: 'Technicien' })).toBeNull();
    expect(within(history).getByRole('row', { name: 'Nicolas · Congés payés' })).toBeInTheDocument();
  });
});
