import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { editAccountSchema, toggleRole } from '@/features/team/schemas';
import { renderRoutes } from '@/test/render';
import type * as AuthApi from './api';
import { setActiveRole } from './api';
import { RoleSwitch, switchableRoles, viewLabel } from './RoleSwitch';
import type { Profile } from './roles';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  setActiveRole: vi.fn(),
}));

const profile = (overrides: Partial<Profile> = {}): Profile => ({
  id: 'p1',
  email: 'karim@test.fr',
  full_name: 'Karim Mansour',
  role: 'reception',
  roles: ['reception', 'technician'],
  home_role: null,
  is_active: true,
  created_at: '2026-09-27T00:00:00Z',
  updated_at: '2026-09-27T00:00:00Z',
  ...overrides,
});

describe('rôles multiples : cases à cocher', () => {
  it('ajoute un rôle aux autres, dans l’ordre de la liste', () => {
    expect(toggleRole(['technician'], 'reception', true)).toEqual(['reception', 'technician']);
  });
  it('direction ou borne cochée : seule', () => {
    expect(toggleRole(['reception', 'technician'], 'direction', true)).toEqual(['direction']);
    expect(toggleRole(['technician'], 'kiosk', true)).toEqual(['kiosk']);
  });
  it('autre rôle coché quand la direction est cochée : la direction est retirée', () => {
    expect(toggleRole(['direction'], 'reception', true)).toEqual(['reception']);
  });
  it('décocher retire le rôle', () => {
    expect(toggleRole(['reception', 'technician'], 'technician', false)).toEqual(['reception']);
  });
  it('le formulaire refuse la direction avec un autre rôle et une liste vide', () => {
    const base = {
      full_name: 'Karim',
      home_role: 'last' as const,
      is_technician: false,
      display_name: '',
      color: null,
      exclude_from_planning: false,
      rest_group: 'none' as const,
      work_days: [1],
      alternance: 'none' as const,
      clock_required: true,
      salary: '',
      salary_from: '2026-12-01',
      leave_days_per_month: 2.5,
    };
    expect(editAccountSchema.safeParse({ ...base, roles: ['direction', 'reception'] }).success).toBe(false);
    expect(editAccountSchema.safeParse({ ...base, roles: [] }).success).toBe(false);
    expect(editAccountSchema.safeParse({ ...base, roles: ['reception', 'accountant'] }).success).toBe(true);
  });
});

describe('rôles multiples : bascule de vue', () => {
  it('un seul rôle : pas de bascule, nom du rôle seul', () => {
    const single = profile({ role: 'technician', roles: ['technician'] });
    expect(switchableRoles(single)).toEqual([]);
    expect(viewLabel(single)).toBe('Technicien');
  });

  it('plusieurs rôles : « Vue réception » sous le nom', () => {
    expect(viewLabel(profile())).toBe('Vue réception');
  });

  it('le menu liste les rôles du compte et bascule vers l’autre vue', async () => {
    vi.mocked(setActiveRole).mockResolvedValue('technician');
    renderRoutes([{ path: '/', element: <RoleSwitch profile={profile()} /> }], { initialPath: '/' });
    await userEvent.click(screen.getByRole('button', { name: 'Changer de vue' }));
    expect(screen.getByText('Voir l’appli en tant que')).toBeInTheDocument();
    expect(screen.getByLabelText('Vue actuelle')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('menuitem', { name: /Technicien/ }));
    await waitFor(() => expect(setActiveRole).toHaveBeenCalled());
    expect(vi.mocked(setActiveRole).mock.calls[0]?.[0]).toBe('technician');
  });

  it('compte à un seul rôle : aucun bouton', () => {
    renderRoutes([{ path: '/', element: <RoleSwitch profile={profile({ roles: ['reception'] })} /> }], {
      initialPath: '/',
    });
    expect(screen.queryByRole('button', { name: 'Changer de vue' })).toBeNull();
  });
});
