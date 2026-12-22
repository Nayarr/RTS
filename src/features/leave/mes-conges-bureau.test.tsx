import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AppLayout } from '@/app/AppLayout';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import type { Profile } from '@/features/auth/roles';
import { fakeSession, renderRoutes } from '@/test/render';
import { fetchMyLeaveRequests } from './api';
import { TechLeavePage } from './TechLeavePage';

const { rpc, from, eq } = vi.hoisted(() => ({ rpc: vi.fn(), from: vi.fn(), eq: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc, from } }));
vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/dashboard/api', () => ({
  fetchOfficeDashboard: vi.fn().mockResolvedValue({ repair_orders: {}, overdue_invoices: { count: 0 } }),
}));
vi.mock('@/features/push/PushBanner', () => ({ PushBanner: () => null }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const as = (role: Profile['role']) =>
  vi.mocked(fetchProfile).mockResolvedValue({
    id: '00000000-0000-0000-0000-0000000000d1',
    email: 'compte@test.fr',
    full_name: 'Compte',
    role,
    roles: [role],
    home_role: null,
    is_active: true,
    created_at: '2026-09-27T00:00:00Z',
    updated_at: '2026-09-27T00:00:00Z',
  });

const renderApp = () =>
  renderRoutes([{ element: <AppLayout />, children: [{ path: '/conges', element: <TechLeavePage /> }] }], {
    auth: { session: fakeSession() },
    initialPath: '/conges',
  });

beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockImplementation((name: string) =>
    Promise.resolve({ data: name === 'current_technician_id' ? 'r1' : null, error: null }),
  );
  const query = {
    select: () => query,
    eq: (...args: unknown[]) => {
      eq(...args);
      return query;
    },
    order: () => query,
    limit: () => Promise.resolve({ data: [], error: null }),
    single: () => Promise.resolve({ data: null, error: null }),
  };
  from.mockReturnValue(query);
});

describe('mes congés : réception et comptable', () => {
  it.each(['reception', 'accountant'] as const)('%s : menu « Mes congés », demande envoyée', async (role) => {
    as(role);
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Mes congés', level: 1 })).toBeInTheDocument();
    const menu = screen.getAllByRole('navigation', { name: 'Navigation principale' })[0]!;
    const link = within(menu).getByRole('link', { name: 'Mes congés' });
    expect(link).toHaveAttribute('href', '/conges');
    expect(link).toHaveAttribute('aria-current', 'page');

    await userEvent.click(screen.getByRole('button', { name: 'Demander un congé' }));
    const dialog = screen.getByRole('dialog', { name: 'Demande de congé' });
    expect(within(dialog).queryByLabelText('Personne')).toBeNull();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Envoyer la demande' }));
    // Sans fiche désignée : la base prend celle du compte connecté
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        'save_leave_request',
        expect.objectContaining({ p_technician_id: undefined, p_leave_type: 'paid_leave' }),
      ),
    );
  });

  it('technicien, alternant compris : l’onglet « Congés » du bas ne change pas', async () => {
    as('technician');
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Congés', level: 1 })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'Congés' })).toHaveAttribute('href', '/conges');
  });

  it('direction : pas d’entrée « Mes congés »', async () => {
    as('direction');
    renderApp();
    expect(await screen.findByRole('link', { name: 'Mon agenda' })).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Mes congés' })).toBeNull();
  });

  it('seulement ses propres congés, rien pour un compte sans fiche', async () => {
    await fetchMyLeaveRequests();
    expect(eq).toHaveBeenCalledWith('technician_id', 'r1');

    from.mockClear();
    rpc.mockResolvedValue({ data: null, error: null });
    expect(await fetchMyLeaveRequests()).toEqual([]);
    expect(from).not.toHaveBeenCalled();
  });
});
