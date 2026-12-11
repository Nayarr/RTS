import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchConsumables, saveConsumable, updateConsumable, type Consumable } from '@/features/catalogs/api';
import type * as CatalogsApi from '@/features/catalogs/api';
import { renderRoutes } from '@/test/render';
import { ConsumablesPanel } from './ConsumablesPanel';

vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogsApi>()),
  fetchConsumables: vi.fn(),
  saveConsumable: vi.fn(),
  updateConsumable: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const product = (overrides: Partial<Consumable>) =>
  ({ unit: 'L', sale_price: 0, category: 'fluid', workshop_visible: true, ...overrides }) as Consumable;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchConsumables).mockResolvedValue([
    product({ id: 'c1', name: 'AdBlue', sale_price: 1.2 }),
    product({ id: 'c2', name: 'Ampoule H7', unit: 'u', category: 'other' }),
  ]);
  vi.mocked(saveConsumable).mockResolvedValue();
  vi.mocked(updateConsumable).mockResolvedValue();
  renderRoutes([{ path: '/', element: <ConsumablesPanel /> }], { initialPath: '/' });
});

describe('réglages : consommables des mécanos', () => {
  it('chaque produit dans son groupe, caché ou montré aux mécanos', async () => {
    const fluids = await screen.findByRole('region', { name: 'Fluides' });
    const others = screen.getByRole('region', { name: 'Ampoules et divers' });
    expect(within(fluids).getByRole('row', { name: 'AdBlue' })).toBeInTheDocument();
    expect(within(fluids).queryByRole('row', { name: 'Ampoule H7' })).toBeNull();
    await userEvent.click(within(others).getByRole('switch', { name: 'Ampoule H7 : proposé aux mécanos' }));
    expect(updateConsumable).toHaveBeenCalledWith('c2', { workshop_visible: false });
  });

  it('ajoute une ampoule, comptée en pièces', async () => {
    const others = await screen.findByRole('region', { name: 'Ampoules et divers' });
    await userEvent.type(
      within(others).getByLabelText('Nouveau produit (Ampoules et divers) : nom'),
      'Ampoule H4',
    );
    await userEvent.type(
      within(others).getByLabelText('Nouveau produit (Ampoules et divers) : vente HT par unité'),
      '4,50',
    );
    await userEvent.click(within(others).getByRole('button', { name: 'Ajouter' }));
    await waitFor(() =>
      expect(saveConsumable).toHaveBeenCalledWith(
        null,
        {
          name: 'Ampoule H4',
          unit: 'u',
          sale_price: 4.5,
          category: 'other',
          purchase_price: 0,
          alert_threshold: null,
        },
        null,
      ),
    );
  });

  it('modifie le nom et le prix d’un produit', async () => {
    const name = await screen.findByLabelText('AdBlue : nom');
    await userEvent.clear(name);
    await userEvent.type(name, 'AdBlue vrac');
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    expect(updateConsumable).toHaveBeenCalledWith('c1', {
      name: 'AdBlue vrac',
      unit: 'L',
      sale_price: 1.2,
    });
  });
});
