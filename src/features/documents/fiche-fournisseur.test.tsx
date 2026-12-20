import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPart, fetchSupplierName, type Part } from '@/features/catalogs/api';
import type * as CatalogApi from '@/features/catalogs/api';
import { renderRoutes } from '@/test/render';
import { PartFicheDialog, type PartLine } from './PartFicheDialog';

vi.mock('@/features/catalogs/api', async (importOriginal) => ({
  ...(await importOriginal<typeof CatalogApi>()),
  ensureSupplier: vi.fn((name: string) => Promise.resolve(name ? `s-${name}` : null)),
  fetchPart: vi.fn(),
  fetchSupplierName: vi.fn(),
  saveCatalogPart: vi.fn().mockResolvedValue('p1'),
}));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

const disque: PartLine = {
  description: 'Disque de frein arrière',
  unit_price: 156,
  quantity: 2,
  purchase_price: 96,
  shipping_cost: null,
  brand: 'BREMMAN',
  manufacturer_ref: 'FRE-11278',
  oem_ref: 'A9754230312',
  vehicle_ref: 'Mercedes Actros',
  part_id: null,
  supplier_id: 's1',
};

const open = (line: PartLine) => {
  const onSave = vi.fn().mockResolvedValue(undefined);
  renderRoutes([{ path: '/', element: <PartFicheDialog line={line} onSave={onSave} onClose={vi.fn()} /> }]);
  return onSave;
};

describe('fiche d’une pièce du document : fournisseur et référence véhicule', () => {
  beforeEach(() => {
    vi.mocked(fetchSupplierName).mockResolvedValue('Autodistribution');
    vi.mocked(fetchPart).mockResolvedValue({
      id: 'p1',
      supplier_name: 'Distri PL',
      vehicle_ref: 'Volvo FH 500',
    } as Part);
  });

  it('pièce hors base : fournisseur et véhicule de la ligne affichés dès la première ouverture, puis enregistrés', async () => {
    const onSave = open(disque);
    await waitFor(() => expect(screen.getByLabelText('Fournisseur')).toHaveValue('Autodistribution'));
    expect(screen.getByLabelText('Référence véhicule')).toHaveValue('Mercedes Actros');
    await userEvent.click(screen.getByRole('button', { name: 'Enregistrer' }));
    await waitFor(() =>
      expect(onSave).toHaveBeenCalledWith(
        expect.objectContaining({ supplier_id: 's-Autodistribution', vehicle_ref: 'Mercedes Actros' }),
      ),
    );
  });

  it('pièce de la base : fournisseur et véhicule de la ligne passent avant ceux du catalogue', async () => {
    open({ ...disque, part_id: 'p1' });
    await waitFor(() => expect(screen.getByLabelText('Fournisseur')).toHaveValue('Autodistribution'));
    expect(screen.getByLabelText('Référence véhicule')).toHaveValue('Mercedes Actros');
  });

  it('ancienne ligne sans fournisseur ni véhicule : ceux du catalogue', async () => {
    open({ ...disque, part_id: 'p1', supplier_id: null, vehicle_ref: null });
    await waitFor(() => expect(screen.getByLabelText('Fournisseur')).toHaveValue('Distri PL'));
    expect(screen.getByLabelText('Référence véhicule')).toHaveValue('Volvo FH 500');
  });
});
