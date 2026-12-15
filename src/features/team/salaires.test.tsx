import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { deleteSalary, fetchRestReferenceMonday, fetchTeam, saveSalary } from './api';
import type * as TeamApi from './api';
import { salaryOn } from './schemas';
import { TeamPage } from './TeamPage';
import type { Salary, TeamMember } from './types';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof TeamApi>()),
  fetchTeam: vi.fn(),
  fetchRestReferenceMonday: vi.fn(),
  fetchScheduleExceptions: vi.fn().mockResolvedValue([]),
  saveTechnician: vi.fn().mockResolvedValue(undefined),
  updateProfile: vi.fn().mockResolvedValue(undefined),
  saveSalary: vi.fn().mockResolvedValue(undefined),
  deleteSalary: vi.fn().mockResolvedValue(undefined),
}));

const member = (salaries: Salary[]): TeamMember => ({
  id: 'a1',
  email: 'alice@test.fr',
  full_name: 'Alice Martin',
  role: 'technician',
  roles: ['technician'],
  home_role: null,
  is_active: true,
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
  technician: {
    id: 't1',
    profile_id: 'a1',
    display_name: 'Alice',
    color: '#2A6B52',
    exclude_from_planning: false,
    rest_group: null,
    work_days: [1, 2, 3, 4, 5],
    alternance: null,
    clock_required: true,
    leave_days_per_month: 2.5,
    is_active: true,
    sort_order: 0,
    legacy_email: null,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  },
  pinSetAt: null,
  salaries,
});
const old: Salary = { id: 's1', monthly_cost: 3500, starts_on: '2026-01-01' };

const renderTeam = (salaries: Salary[]) => {
  vi.mocked(fetchProfile).mockResolvedValue({
    ...member([]),
    id: 'd1',
    role: 'direction',
    roles: ['direction'],
  });
  vi.mocked(fetchTeam).mockResolvedValue([member(salaries)]);
  vi.mocked(fetchRestReferenceMonday).mockResolvedValue(null);
  renderRoutes([{ path: '/equipe', element: <TeamPage /> }], {
    initialPath: '/equipe',
    auth: { session: fakeSession() },
  });
};
const openEdit = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Actions pour Alice Martin' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: /Modifier/ }));
  return screen.findByRole('dialog');
};

beforeEach(() => {
  vi.mocked(saveSalary).mockClear();
  vi.mocked(deleteSalary).mockClear();
});

describe('salaires', () => {
  it('salaire en vigueur à une date', () => {
    const raise: Salary = { id: 's2', monthly_cost: 4000, starts_on: '2026-06-01' };
    expect(salaryOn([raise, old], '2026-05-31')).toBe(old);
    expect(salaryOn([raise, old], '2026-06-01')).toBe(raise);
    expect(salaryOn([raise, old], '2025-12-31')).toBeUndefined();
  });

  it('colonne Salaire : montant, ou « À saisir »', async () => {
    renderTeam([]);
    expect(within(await screen.findByRole('table')).getByText('À saisir')).toBeInTheDocument();
  });

  it('augmentation enregistrée à sa date d’effet', async () => {
    renderTeam([old]);
    expect(within(await screen.findByRole('table')).getByText(/3\s500,00/)).toBeInTheDocument();
    const dialog = await openEdit();
    const cost = within(dialog).getByLabelText('Coût par mois (€)');
    expect(cost).toHaveValue('3500');
    await userEvent.clear(cost);
    await userEvent.type(cost, '3800,50');
    await userEvent.clear(within(dialog).getByLabelText('À partir du'));
    await userEvent.type(within(dialog).getByLabelText('À partir du'), '2026-06-01');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(saveSalary).toHaveBeenCalledWith('a1', 3800.5, '2026-06-01'));
  });

  it('salaire pas touché : rien d’enregistré', async () => {
    renderTeam([old]);
    const dialog = await openEdit();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(saveSalary).not.toHaveBeenCalled();
  });

  it('montant invalide refusé', async () => {
    renderTeam([]);
    const dialog = await openEdit();
    await userEvent.type(within(dialog).getByLabelText('Coût par mois (€)'), 'abc');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Enregistrer' }));
    expect(await within(dialog).findByText(/Nombre attendu/)).toBeInTheDocument();
    expect(saveSalary).not.toHaveBeenCalled();
  });

  it('salaire saisi par erreur : supprimé', async () => {
    renderTeam([old]);
    const dialog = await openEdit();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Supprimer le salaire du 01/01/2026' }));
    await waitFor(() => expect(deleteSalary).toHaveBeenCalledWith('s1'));
  });
});
