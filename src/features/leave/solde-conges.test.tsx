import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import type { Profile } from '@/features/auth/roles';
import { fetchActiveTechnicians } from '@/features/repair-orders/api';
import type * as RepairOrdersApi from '@/features/repair-orders/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { fetchLeaveRequests } from './api';
import type * as LeaveApi from './api';
import {
  fetchLeaveBalances,
  fetchLeaveLedger,
  formatDays,
  type LeaveBalance,
  type LedgerRow,
  setLeaveBalance,
} from './balance';
import type * as Balance from './balance';
import { LeavePage } from './LeavePage';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof LeaveApi>()),
  fetchLeaveRequests: vi.fn(),
}));
vi.mock('./balance', async (importOriginal) => ({
  ...(await importOriginal<typeof Balance>()),
  fetchLeaveBalances: vi.fn(),
  fetchLeaveLedger: vi.fn(),
  setLeaveBalance: vi.fn(),
}));
vi.mock('@/features/repair-orders/api', async (importOriginal) => ({
  ...(await importOriginal<typeof RepairOrdersApi>()),
  fetchActiveTechnicians: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const profile = (role: Profile['role']): Profile => ({
  id: '00000000-0000-0000-0000-0000000000d1',
  email: 'direction@test.fr',
  full_name: 'Direction',
  role,
  roles: [role],
  home_role: null,
  is_active: true,
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
});

const balance = (overrides: Partial<LeaveBalance> = {}): LeaveBalance => ({
  technician_id: 't1',
  display_name: 'Alice',
  leave_days_per_month: 2.5,
  reference_on: '2026-09-30',
  reference_balance: 12.5,
  accrued: 2.5,
  taken: 0.5,
  upcoming: 4,
  balance: 14.5,
  remaining: 10.5,
  ...overrides,
});

const ledgerRow = (overrides: Partial<LedgerRow>): LedgerRow => ({
  on_date: '2026-10-31',
  kind: 'accrual',
  days: 2.5,
  balance: null,
  leave_id: null,
  ends_on: null,
  start_time: null,
  end_time: null,
  comment: null,
  author: null,
  created_at: null,
  ...overrides,
});

const LEDGER: LedgerRow[] = [
  ledgerRow({
    on_date: '2026-12-21',
    ends_on: '2026-12-24',
    kind: 'leave',
    days: -4,
    balance: 10.5,
    leave_id: 'l2',
  }),
  ledgerRow({
    on_date: '2026-11-10',
    ends_on: '2026-11-10',
    kind: 'leave',
    days: -0.5,
    balance: 14.5,
    leave_id: 'l1',
    start_time: '14:00:00',
    end_time: '18:00:00',
    comment: 'Rendez-vous',
  }),
  ledgerRow({
    on_date: '2026-11-02',
    kind: 'rate',
    days: 2.08,
    comment: 'Acquisition passée de 2,5 à 2,08 j par mois',
    author: 'Direction',
  }),
  ledgerRow({ on_date: '2026-10-31', kind: 'accrual', days: 2.5, balance: 15 }),
  ledgerRow({
    on_date: '2026-09-30',
    kind: 'balance',
    days: 12.5,
    balance: 12.5,
    comment: 'Solde de départ',
    author: 'Direction',
  }),
];

const renderPage = (role: Profile['role'] = 'direction') => {
  vi.mocked(fetchProfile).mockResolvedValue(profile(role));
  return renderRoutes([{ path: '/pointages/conges', element: <LeavePage /> }], {
    initialPath: '/pointages/conges',
    auth: { session: fakeSession() },
  });
};

beforeEach(() => {
  vi.mocked(fetchLeaveRequests).mockResolvedValue([]);
  vi.mocked(fetchActiveTechnicians).mockResolvedValue([{ id: 't1', display_name: 'Alice', color: null }]);
  vi.mocked(fetchLeaveBalances).mockResolvedValue([
    balance(),
    balance({
      technician_id: 't2',
      display_name: 'Bruno',
      reference_on: null,
      reference_balance: null,
      accrued: null,
      taken: null,
      upcoming: null,
      balance: null,
      remaining: null,
    }),
    balance({
      technician_id: 't3',
      display_name: 'Camille',
      leave_days_per_month: 2.08,
      upcoming: 0,
      balance: -1,
      remaining: -1,
    }),
  ]);
  vi.mocked(fetchLeaveLedger).mockResolvedValue(LEDGER);
  vi.mocked(setLeaveBalance).mockResolvedValue(undefined);
});

describe('solde de congés : format', () => {
  it('jours à la française, signe pour les mouvements', () => {
    expect(formatDays(7.75)).toBe('7,75 j');
    expect(formatDays(2.5, true)).toBe('+2,5 j');
    expect(formatDays(-0.25, true)).toBe('-0,25 j');
    expect(formatDays(null)).toBe('-');
  });
});

describe('solde de congés : vue direction', () => {
  it('soldes de l’équipe : acquis par mois, solde, posés à venir, restant ; à saisir sans solde', async () => {
    renderPage();
    const card = await screen.findByRole('region', { name: 'Soldes de congés' });
    expect(await within(card).findByRole('row', { name: 'Solde de Alice' })).toHaveTextContent(
      'Alice2,5 j14,5 j4 j10,5 j',
    );
    expect(within(card).getByRole('row', { name: 'Solde de Bruno' })).toHaveTextContent(
      'Bruno2,5 jÀ saisir--',
    );
    const camille = within(card).getByRole('row', { name: 'Solde de Camille' });
    expect(camille).toHaveTextContent('Camille2,08 j-1 j--1 j');
    expect(within(camille).getAllByRole('cell')[4]).toHaveClass('text-destructive');
  });

  it('historique : soldes saisis, acquisitions, congés pris avec la date et les heures', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Historique de Alice' }));
    const dialog = await screen.findByRole('dialog', { name: 'Congés de Alice' });
    expect(fetchLeaveLedger).toHaveBeenCalledWith('t1');
    expect(within(dialog).getByRole('list', { name: 'Solde' })).toHaveTextContent(
      'Solde au jour14,5 jCongés posés à venir4 jRestant10,5 j',
    );
    const history = within(dialog).getByRole('region', { name: 'Historique' });
    const rows = (await within(history).findAllByRole('row')).slice(1).map((row) => row.textContent);
    expect(rows).toEqual([
      'du 21/12/2026 au 24/12/2026Congé payé-4 j10,5 j',
      'le 10/11/2026 de 14:00 à 18:00Congé payéRendez-vous-0,5 j14,5 j',
      '02/11/2026Acquisition modifiéeAcquisition passée de 2,5 à 2,08 j par mois · par Direction',
      '31/10/2026Congés acquis du mois+2,5 j15 j',
      '30/09/2026Solde saisiSolde de départ · par Direction12,5 j12,5 j',
    ]);
  });

  it('la direction saisit le solde (date et motif), le champ se vide ensuite', async () => {
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Historique de Alice' }));
    const dialog = await screen.findByRole('dialog', { name: 'Congés de Alice' });
    const form = within(dialog).getByRole('form', { name: 'Saisir le solde' });

    await userEvent.click(within(form).getByRole('button', { name: 'Enregistrer le solde' }));
    expect(await within(form).findByText('Indique le solde en jours')).toBeInTheDocument();
    expect(setLeaveBalance).not.toHaveBeenCalled();

    await userEvent.type(within(form).getByLabelText('Solde (jours)'), '12.555');
    await userEvent.click(within(form).getByRole('button', { name: 'Enregistrer le solde' }));
    expect(await within(form).findByText('Deux décimales au plus')).toBeInTheDocument();

    const amount = within(form).getByLabelText('Solde (jours)');
    await userEvent.clear(amount);
    await userEvent.type(amount, '12.5');
    const date = within(form).getByLabelText('Au soir du');
    await userEvent.clear(date);
    await userEvent.type(date, '2026-09-30');
    await userEvent.type(within(form).getByLabelText('Motif'), 'Solde de départ');
    await userEvent.click(within(form).getByRole('button', { name: 'Enregistrer le solde' }));

    await waitFor(() =>
      expect(setLeaveBalance).toHaveBeenCalledWith({
        technician_id: 't1',
        balance: 12.5,
        effective_on: '2026-09-30',
        comment: 'Solde de départ',
      }),
    );
    await waitFor(() => expect(amount).toHaveValue(null));
    expect(within(form).getByLabelText('Motif')).toHaveValue('');
  });

  it('sans solde saisi : invitation à saisir le solde de départ', async () => {
    vi.mocked(fetchLeaveLedger).mockResolvedValue([]);
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Historique de Bruno' }));
    const dialog = await screen.findByRole('dialog', { name: 'Congés de Bruno' });
    expect(dialog).toHaveTextContent(
      'Aucun solde saisi : indique le solde de départ pour lancer le compteur.',
    );
    expect(await within(dialog).findByText('Aucun mouvement.')).toBeInTheDocument();
  });

  it('le comptable consulte les soldes et l’historique sans saisir', async () => {
    renderPage('accountant');
    await userEvent.click(await screen.findByRole('button', { name: 'Historique de Alice' }));
    const dialog = await screen.findByRole('dialog', { name: 'Congés de Alice' });
    expect(await within(dialog).findAllByRole('row')).toHaveLength(6);
    expect(within(dialog).queryByRole('form', { name: 'Saisir le solde' })).not.toBeInTheDocument();
  });
});
