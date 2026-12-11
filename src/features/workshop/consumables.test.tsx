import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import type * as WorkshopApi from './api';
import { addConsumable, fetchOrderConsumables, fetchWorkshopConsumables, removeConsumable } from './api';
import { ConsumablesSection } from './order/ConsumablesSection';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof WorkshopApi>()),
  fetchOrderConsumables: vi.fn(),
  fetchWorkshopConsumables: vi.fn(),
  addConsumable: vi.fn(),
  removeConsumable: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const setup = (locked = false) =>
  renderRoutes([{ path: '/', element: <ConsumablesSection repairOrderId="ro1" locked={locked} /> }], {
    initialPath: '/',
  });

const openDialog = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Ajouter un consommable' }));
  return screen.findByRole('dialog', { name: 'Consommable utilisé' });
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchOrderConsumables).mockResolvedValue([]);
  vi.mocked(fetchWorkshopConsumables).mockResolvedValue([
    { id: 'huile', name: 'Huile 15W40', unit: 'L', category: 'fluid' },
    { id: 'h7', name: 'Ampoule H7', unit: 'u', category: 'other' },
  ]);
  vi.mocked(addConsumable).mockResolvedValue();
  vi.mocked(removeConsumable).mockResolvedValue();
});

describe('consommables du mécano', () => {
  it('choisit un fluide et sa quantité à virgule', async () => {
    setup();
    const dialog = await openDialog();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Huile 15W40' }));
    const quantity = within(dialog).getByLabelText('Quantité en litres');
    await userEvent.clear(quantity);
    await userEvent.type(quantity, '4,5');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter 4,5 L' }));
    await waitFor(() =>
      expect(addConsumable).toHaveBeenCalledWith('ro1', { consumableId: 'huile', quantity: 4.5 }),
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('compte les ampoules en pièces, avec le bouton plus', async () => {
    setup();
    const dialog = await openDialog();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Ampoule H7' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Plus' }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter 2' }));
    await waitFor(() =>
      expect(addConsumable).toHaveBeenCalledWith('ro1', { consumableId: 'h7', quantity: 2 }),
    );
  });

  it('produit hors liste : écrit à la main, même si la liste ne se charge pas', async () => {
    vi.mocked(fetchWorkshopConsumables).mockRejectedValue(new Error('réseau'));
    setup();
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Autre…' }));
    expect(within(dialog).getByRole('button', { name: 'Ajouter' })).toBeDisabled();
    await userEvent.type(within(dialog).getByLabelText('Produit'), 'Fusible 10 A');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter 1' }));
    await waitFor(() =>
      expect(addConsumable).toHaveBeenCalledWith('ro1', { label: 'Fusible 10 A', quantity: 1 }),
    );
  });

  it('retire ses propres lignes seulement', async () => {
    vi.mocked(fetchOrderConsumables).mockResolvedValue([
      { id: 'a', name: 'Huile 15W40', quantity: 32, unit: 'L', is_mine: true },
      { id: 'b', name: 'AdBlue', quantity: 10, unit: 'L', is_mine: false },
    ]);
    setup();
    expect(await screen.findByText('32 L')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Retirer AdBlue' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Retirer Huile 15W40' }));
    await waitFor(() => expect(removeConsumable).toHaveBeenCalledWith('ro1', 'a'));
  });

  it('OR terminé : lecture seule', async () => {
    vi.mocked(fetchOrderConsumables).mockResolvedValue([
      { id: 'a', name: 'Huile 15W40', quantity: 32, unit: 'L', is_mine: true },
    ]);
    setup(true);
    expect(await screen.findByText('32 L')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});
