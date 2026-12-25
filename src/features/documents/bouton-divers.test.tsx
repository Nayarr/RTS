import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchProfile } from '@/features/auth/api';
import type * as AuthApi from '@/features/auth/api';
import { fetchMiscLines, type MiscLine } from '@/features/catalogs/api';
import type * as CatalogApi from '@/features/catalogs/api';
import { fakeSession, renderRoutes } from '@/test/render';
import { AddLineButtons } from './AddLineButtons';
import type { EditableLine } from './lines';

vi.mock('@/features/auth/api', async (importOriginal) => ({
  ...(await importOriginal<typeof AuthApi>()),
  fetchProfile: vi.fn(),
}));
vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogApi>()),
  fetchMiscLines: vi.fn(),
}));
vi.mock('./hooks', () => ({ useServicePackages: () => ({ data: [] }), useLaborRates: () => ({ data: [] }) }));

const item = (overrides: Partial<MiscLine>) =>
  ({ quantity: 1, is_active: true, is_supplies: false, default_price: null, ...overrides }) as MiscLine;
const onAdd = vi.fn();

async function openMenu(
  role: 'direction' | 'reception',
  lines: Pick<EditableLine, 'line_type' | 'description'>[] = [],
) {
  vi.mocked(fetchProfile).mockResolvedValue({
    id: 'u1',
    email: 'compte@test.fr',
    full_name: 'Compte',
    role,
    roles: [role],
    home_role: null,
    is_active: true,
    created_at: '',
    updated_at: '',
  });
  renderRoutes(
    [
      {
        path: '/',
        element: <AddLineButtons vehicleType="pl" laborRate={90} lines={lines} onAdd={onAdd} />,
      },
    ],
    { initialPath: '/', auth: { session: fakeSession() } },
  );
  await userEvent.click(screen.getByRole('button', { name: 'Divers' }));
}

beforeEach(() => {
  onAdd.mockReset().mockResolvedValue(undefined);
  vi.mocked(fetchMiscLines).mockResolvedValue([
    item({ id: 'm0', label: 'Fournitures et recyclage', is_supplies: true, default_price: 15 }),
    item({ id: 'm1', label: 'Carburant' }),
    item({ id: 'm2', label: 'Câblage électrique', default_price: 80, is_active: false }),
  ]);
});

describe('bouton « Divers »', () => {
  it('lignes proposées avec leur prix, ajoutées en un clic', async () => {
    await openMenu('reception');
    expect(
      await screen.findByRole('menuitem', { name: /Fournitures et recyclage\s*15,00\s€/ }),
    ).toBeVisible();
    // Ligne désactivée dans les Réglages : pas proposée
    expect(screen.queryByRole('menuitem', { name: /Câblage/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /Gérer les lignes/ })).toBeNull();
    await userEvent.click(screen.getByRole('menuitem', { name: /Carburant\s*Prix à saisir/ }));
    expect(onAdd).toHaveBeenCalledExactlyOnceWith({
      line_type: 'consumable',
      description: 'Carburant',
      unit_price: null,
      quantity: 1,
    });
  });

  it('fournitures déjà sur le document : pas en double ; une autre ligne peut revenir', async () => {
    await openMenu('reception', [
      { line_type: 'consumable', description: 'Fournitures et recyclage' },
      { line_type: 'consumable', description: 'Carburant' },
    ]);
    expect(
      await screen.findByRole('menuitem', { name: /Fournitures et recyclage\s*Déjà ajoutée/ }),
    ).toHaveAttribute('aria-disabled', 'true');
    await userEvent.click(screen.getByRole('menuitem', { name: /Carburant\s*Déjà ajoutée/ }));
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('direction : lien vers le réglage des lignes', async () => {
    await openMenu('direction');
    await waitFor(() =>
      expect(screen.getByRole('menuitem', { name: 'Gérer les lignes (direction)' })).toHaveAttribute(
        'href',
        '/reglages?onglet=divers',
      ),
    );
  });
});
