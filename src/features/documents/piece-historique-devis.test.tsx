import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  ensureSupplier,
  fetchPart,
  fetchPartFigures,
  fetchPartReferences,
  savePartSalePrice,
  type Part,
  type PartFigures,
  type PartReference,
} from '@/features/catalogs/api';
import type * as CatalogApi from '@/features/catalogs/api';
import { renderRoutes } from '@/test/render';
import { AddLineButtons } from './AddLineButtons';

vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogApi>()),
  ensureSupplier: vi.fn((name: string) => Promise.resolve(name ? `s-${name}` : null)),
  fetchPart: vi.fn(),
  fetchMiscLines: vi.fn().mockResolvedValue([]),
  fetchParts: vi.fn().mockResolvedValue([]),
  fetchPartReferences: vi.fn(),
  fetchPartFigures: vi.fn(),
  savePartSalePrice: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock('./hooks', () => ({
  useServicePackages: () => ({ data: [], isSuccess: true }),
  useLaborRates: () => ({ data: [] }),
}));

const filtre = {
  id: 'p1',
  designation: 'Filtre à huile',
  brand: 'Mann',
  manufacturer_ref: 'HU 711',
  oem_ref: '5010477842',
  vehicle_ref: null,
  supplier_name: 'Distri PL',
  purchase_price: 12.4,
  shipping_cost: null,
  margin_kind: 'percent',
  margin_value: 120,
  sale_price: 24.8,
} as Part;

const references = [
  {
    id: 'r1',
    part_id: 'p1',
    kind: 'oem',
    ref: '5010477842',
    ref_key: '5010477842',
    brand: null,
    brand_key: '',
  },
  {
    id: 'r2',
    part_id: 'p1',
    kind: 'brand',
    ref: 'HU 711',
    ref_key: 'HU711',
    brand: 'Mann',
    brand_key: 'MANN',
  },
  {
    id: 'r3',
    part_id: 'p1',
    kind: 'brand',
    ref: 'F 026 407 108',
    ref_key: 'F026407108',
    brand: 'Bosch',
    brand_key: 'BOSCH',
  },
] as PartReference[];

const figures = {
  part_id: 'p1',
  purchases_count: 6,
  last_price: 12.4,
  last_on: '2026-12-03',
  last_supplier_name: 'Distri PL',
  last_brand: 'Mann',
  last_ref: 'HU 711',
  lowest_price: 11.9,
  lowest_on: '2026-10-18',
  lowest_supplier_name: 'Autodistribution',
  lowest_brand: 'Bosch',
  lowest_ref: 'F 026 407 108',
  rise_percent: 6.9,
} as PartFigures;

const open = async () => {
  vi.mocked(fetchPart).mockResolvedValue(filtre);
  vi.mocked(fetchPartReferences).mockResolvedValue(references);
  vi.mocked(fetchPartFigures).mockResolvedValue([figures]);
  const onAdd = vi.fn().mockResolvedValue(undefined);
  renderRoutes([
    {
      path: '/',
      element: (
        <AddLineButtons
          vehicleType="pl"
          lines={[]}
          laborRate={90}
          onAdd={onAdd}
          tires={{ documentLabel: 'devis', repairOrderId: null, repairOrderNumber: null }}
        />
      ),
    },
  ]);
  await userEvent.click(screen.getByRole('button', { name: 'Ajouter une pièce' }));
  // Références chargées avant la saisie
  await waitFor(() => expect(fetchPartReferences).toHaveBeenCalled());
  return { onAdd, dialog: screen.getByRole('dialog', { name: 'Ajouter une pièce' }) };
};

describe('ajout d’une pièce au devis : historique des achats', () => {
  it('référence connue : historique, deux prix, la marge donne la vente, prix de vente gardé sur la pièce', async () => {
    vi.mocked(savePartSalePrice).mockResolvedValue();
    const { onAdd, dialog } = await open();
    await userEvent.type(within(dialog).getByLabelText('Référence'), 'hu711');

    const history = await within(dialog).findByRole('region', { name: 'Historique de la pièce' });
    expect(history).toHaveTextContent('Filtre à huile · déjà achetée 6 fois');
    expect(history).toHaveTextContent('Équivalents :Const. 5010477842Mann HU 711Bosch F 026 407 108');
    expect(within(history).getByRole('link', { name: 'Voir la fiche' })).toHaveAttribute(
      'href',
      '/stock/pieces/p1',
    );
    const last = within(history).getByRole('radio', { name: /^Dernier achat/ });
    expect(last).toBeChecked();
    expect(history).toHaveTextContent('▲ +6,9 %');
    expect(history).toHaveTextContent('Mann HU 711 chez Distri PL · 03/12/2026');
    expect(within(dialog).getByLabelText('Prix d’achat HT (€)')).toHaveValue('12,4');
    // Marge de la pièce (120 %) : 12,40 → 27,28
    expect(within(dialog).getByLabelText('Prix de vente HT (€)')).toHaveValue('27,28');

    await userEvent.click(within(history).getByRole('radio', { name: /^Plus bas enregistré/ }));
    expect(within(dialog).getByLabelText('Prix d’achat HT (€)')).toHaveValue('11,9');
    expect(within(dialog).getByLabelText('Fournisseur')).toHaveValue('Autodistribution');
    expect(within(dialog).getByLabelText('Marque')).toHaveValue('Bosch');

    const keep = within(dialog).getByRole('checkbox', { name: /comme prix de vente de la pièce/ });
    expect(keep.closest('label')).toHaveTextContent('(aujourd’hui 24,80');
    await userEvent.click(keep);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter au devis' }));
    await waitFor(() => expect(savePartSalePrice).toHaveBeenCalledWith('p1', 26.18, 11.9));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({
        part_id: 'p1',
        purchase_price: 11.9,
        manufacturer_ref: 'F 026 407 108',
        supplier_id: 's-Autodistribution',
      }),
    );
  });

  it('référence jamais achetée : prix à la main, la référence reste sur la ligne, aucune pièce créée', async () => {
    const { onAdd, dialog } = await open();
    await userEvent.type(within(dialog).getByLabelText('Référence'), '8PK1795X');
    expect(await within(dialog).findByText(/aucun achat/)).toHaveTextContent(
      '« 8PK1795X » : aucun achat. Saisis le prix à la main ; la pièce sera créée quand elle sera posée sur un OR',
    );
    await userEvent.type(within(dialog).getByLabelText('Désignation'), 'Courroie');
    await userEvent.type(within(dialog).getByLabelText('Marque'), 'Gates');
    await userEvent.type(within(dialog).getByLabelText('Fournisseur'), 'Distri PL');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Ajouter au devis' }));
    await waitFor(() =>
      expect(onAdd).toHaveBeenCalledWith(
        expect.objectContaining({
          part_id: null,
          manufacturer_ref: '8PK1795X',
          brand: 'Gates',
          supplier_id: 's-Distri PL',
        }),
      ),
    );
    expect(ensureSupplier).toHaveBeenCalledWith('Distri PL');
  });
});
