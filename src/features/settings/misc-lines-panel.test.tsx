import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMiscLine,
  deleteMiscLine,
  fetchMiscLines,
  updateMiscLine,
  type MiscLine,
} from '@/features/catalogs/api';
import type * as CatalogsApi from '@/features/catalogs/api';
import { renderRoutes } from '@/test/render';
import { MiscLinesPanel } from './MiscLinesPanel';

vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogsApi>()),
  fetchMiscLines: vi.fn(),
  createMiscLine: vi.fn(),
  updateMiscLine: vi.fn(),
  deleteMiscLine: vi.fn(),
  reorderMiscLines: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const line = (overrides: Partial<MiscLine>) =>
  ({
    unit_price: null,
    default_price: null,
    quantity: 1,
    is_active: true,
    is_supplies: false,
    ...overrides,
  }) as MiscLine;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(fetchMiscLines).mockResolvedValue([
    line({ id: 'm0', label: 'Fournitures et recyclage', is_supplies: true, default_price: 15 }),
    line({ id: 'm1', label: 'Carburant' }),
  ]);
  renderRoutes([{ path: '/', element: <MiscLinesPanel /> }], { initialPath: '/' });
});

describe('réglages : lignes « Divers »', () => {
  it('ajoute une ligne avec son prix ; un prix faux bloque l’ajout', async () => {
    const form = within(await screen.findByRole('form', { name: 'Nouvelle ligne' }));
    const add = form.getByRole('button', { name: 'Ajouter' });
    expect(add).toBeDisabled();
    await userEvent.type(form.getByLabelText('Nouvelle ligne : libellé'), 'Câblage électrique');
    const price = form.getByLabelText('Nouvelle ligne : prix de vente HT');
    await userEvent.type(price, 'abc');
    expect(add).toBeDisabled();
    fireEvent.change(price, { target: { value: '80,50' } });
    await userEvent.click(add);
    expect(createMiscLine).toHaveBeenCalledExactlyOnceWith({
      label: 'Câblage électrique',
      unit_price: 80.5,
      quantity: 1,
    });
    await waitFor(() => expect(form.getByLabelText('Nouvelle ligne : libellé')).toHaveValue(''));
  });

  it('fournitures : prix repris des réglages, ni modifiables ni supprimables, mais désactivables', async () => {
    const row = await screen.findByRole('listitem', { name: 'Fournitures et recyclage' });
    expect(row).toHaveTextContent(/15,00\s€/);
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(within(row).queryByRole('button', { name: /Supprimer/ })).toBeNull();
    await userEvent.click(within(row).getByRole('switch', { name: 'Fournitures et recyclage : proposée' }));
    expect(updateMiscLine).toHaveBeenCalledWith('m0', { is_active: false });
  });

  it('modifie puis supprime une ligne, après confirmation', async () => {
    const row = await screen.findByRole('listitem', { name: 'Carburant' });
    await userEvent.type(within(row).getByLabelText('Carburant : prix de vente HT'), '50');
    await userEvent.click(within(row).getByRole('button', { name: 'Enregistrer' }));
    expect(updateMiscLine).toHaveBeenCalledWith('m1', { label: 'Carburant', unit_price: 50, quantity: 1 });
    await userEvent.click(within(row).getByRole('button', { name: 'Supprimer Carburant' }));
    expect(deleteMiscLine).not.toHaveBeenCalled();
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Supprimer' }));
    expect(deleteMiscLine).toHaveBeenCalledWith('m1');
  });
});
