import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderRoutes } from '@/test/render';
import {
  fetchPart,
  fetchPartFigures,
  fetchPartPurchases,
  fetchPartReferences,
  fetchPartStats,
  savePartSalePrice,
  type Part,
  type PartFigures,
  type PartPurchase,
  type PartReference,
  type PartStats,
} from './api';
import type * as CatalogApi from './api';
import { PartPage } from './PartPage';

vi.mock('./api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogApi>()),
  fetchPart: vi.fn(),
  fetchPartFigures: vi.fn(),
  fetchPartPurchases: vi.fn(),
  fetchPartReferences: vi.fn(),
  fetchPartStats: vi.fn(),
  savePartSalePrice: vi.fn(),
}));
vi.mock('@/features/auth/useProfile', () => ({ useProfile: () => ({ data: { role: 'reception' } }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const purchase = (patch: Partial<PartPurchase>): PartPurchase =>
  ({
    id: 'a1',
    part_id: 'p1',
    supplier_id: 's1',
    supplier_name: 'Distri PL',
    brand: 'Mann',
    manufacturer_ref: 'HU 711',
    quantity: 1,
    repair_order_id: 'or1',
    repair_order_number: '2026-0431',
    plate: 'GH-482-TK',
    created_at: '2026-12-03T09:00:00Z',
    ...patch,
  }) as PartPurchase;

const purchases = [
  purchase({ id: 'a1', purchased_on: '2026-12-03', unit_price: 12.4 }),
  purchase({ id: 'a2', purchased_on: '2026-11-14', unit_price: 11.6, repair_order_number: '2026-0398' }),
  purchase({
    id: 'a3',
    purchased_on: '2026-10-18',
    unit_price: 11.9,
    supplier_id: 's2',
    supplier_name: 'Autodistribution',
    brand: 'Bosch',
    manufacturer_ref: 'F 026 407 108',
    repair_order_number: '2026-0341',
  }),
];

const references = [
  { id: 'r1', part_id: 'p1', kind: 'oem', ref: '5010477842', brand: null },
  { id: 'r2', part_id: 'p1', kind: 'brand', ref: 'HU 711', brand: 'Mann' },
] as PartReference[];

const setup = () => {
  vi.mocked(fetchPart).mockResolvedValue({
    id: 'p1',
    designation: 'Filtre à huile',
    sale_price: 24.8,
    purchase_price: 12.4,
  } as Part);
  vi.mocked(fetchPartPurchases).mockResolvedValue(purchases);
  vi.mocked(fetchPartReferences).mockResolvedValue(references);
  vi.mocked(fetchPartStats).mockResolvedValue([{ id: 'p1', designation: 'Filtre à huile' } as PartStats]);
  vi.mocked(fetchPartFigures).mockResolvedValue([
    {
      part_id: 'p1',
      purchases_count: 3,
      first_purchase_on: '2026-10-18',
      last_price: 12.4,
      last_on: '2026-12-03',
      last_supplier_name: 'Distri PL',
      last_brand: 'Mann',
      lowest_price: 11.6,
      lowest_on: '2026-11-14',
      lowest_supplier_name: 'Distri PL',
      lowest_brand: 'Mann',
      previous_price: 11.6,
      previous_on: '2026-11-14',
      rise_percent: 6.9,
      other_price: 11.9,
      other_supplier_name: 'Autodistribution',
    } as PartFigures,
  ]);
  return renderRoutes([{ path: '/stock/pieces/:partId', element: <PartPage /> }], {
    initialPath: '/stock/pieces/p1',
  });
};

describe('fiche d’une pièce', () => {
  it('références, chiffres, alerte de hausse, courbes par fournisseur et achats', async () => {
    setup();
    expect(await screen.findByText('Const. 5010477842')).toBeInTheDocument();
    expect(screen.getAllByText('Mann HU 711')[0]).toHaveClass('badge');
    const tiles = screen.getByRole('list', { name: 'Chiffres de la pièce' });
    expect(tiles).toHaveTextContent('Achats3depuis le 18/10/2026');
    expect(tiles).toHaveTextContent('modifiable · marge 100 %');
    expect(await screen.findByRole('alert')).toHaveTextContent('Hausse chez Distri PL');
    expect(screen.getByRole('group', { name: 'Fournisseur du graphique' })).toHaveTextContent(
      'TousAutodistributionDistri PL',
    );
    const table = screen.getByRole('table', { name: 'Achats de la pièce' });
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByRole('link', { name: '2026-0431 · GH-482-TK' })).toHaveAttribute(
      'href',
      '/or/or1',
    );

    await userEvent.selectOptions(screen.getByRole('combobox'), 'Autodistribution');
    expect(within(table).getAllByRole('row')).toHaveLength(2);
  });

  it('le prix de vente se modifie sur la fiche', async () => {
    vi.mocked(savePartSalePrice).mockResolvedValue();
    setup();
    await userEvent.click(await screen.findByRole('button', { name: 'Modifier le prix de vente' }));
    const input = screen.getByLabelText('Prix de vente HT');
    await userEvent.clear(input);
    await userEvent.type(input, '27,30');
    await userEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(savePartSalePrice).toHaveBeenCalledWith('p1', 27.3, 12.4));
  });
});
