import { beforeEach, describe, expect, it, vi } from 'vitest';
import { saveCatalogPart } from './api';

const { insert, rpc, update } = vi.hoisted(() => {
  const saved = () => ({ select: () => Promise.resolve({ data: [{ id: 'p1' }], error: null }) });
  return {
    insert: vi.fn(() => saved()),
    rpc: vi.fn(),
    update: vi.fn(() => ({ eq: () => saved() })),
  };
});

vi.mock('@/lib/supabase', () => ({
  supabase: { rpc, from: () => ({ insert, update }) },
}));

/** Réponse de resolve_part (ensure_supplier : fournisseur vide, pas d'appel). */
const resolved = (created: boolean) =>
  rpc.mockResolvedValue({ data: [{ part_id: 'p1', created }], error: null });

const line = {
  designation: 'Filtre huile moteur',
  brand: 'Mann',
  manufacturer_ref: 'HU 711',
  oem_ref: '5010477842',
  supplier_name: '',
  purchase_price: 12.4,
  sale_price: 27.3,
  margin_kind: 'percent',
  margin_value: 120,
} as const;

describe('pièce gardée dans la base', () => {
  beforeEach(() => {
    insert.mockClear();
    update.mockClear();
    rpc.mockReset();
  });

  it('cherche la pièce par ses références', async () => {
    resolved(false);
    await saveCatalogPart(line, { partId: 'p0' });
    expect(rpc).toHaveBeenCalledWith('resolve_part', {
      p_designation: 'Filtre huile moteur',
      p_oem_ref: '5010477842',
      p_brand: 'Mann',
      p_manufacturer_ref: 'HU 711',
      p_part_id: 'p0',
    });
  });

  it('pièce existante : dernier prix d’achat mis à jour, désignation et prix de vente gardés', async () => {
    resolved(false);
    await expect(saveCatalogPart(line)).resolves.toBe('p1');
    expect(update).toHaveBeenCalledWith({ purchase_price: 12.4, is_active: true, supplier_id: null });
    expect(insert).not.toHaveBeenCalled();
  });

  it('pièce existante, case cochée : le prix de vente saisi est gardé sur la pièce', async () => {
    resolved(false);
    await saveCatalogPart(line, { saveSalePrice: true });
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ sale_price: 27.3, margin_kind: 'percent', margin_value: 120 }),
    );
  });

  it('nouvelle pièce : enregistrée avec tout ce qui est saisi', async () => {
    resolved(true);
    await saveCatalogPart(line);
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({
        designation: 'Filtre huile moteur',
        oem_ref: '5010477842',
        sale_price: 27.3,
      }),
    );
  });

  it('vendue sous son prix d’achat : marge négative non envoyée à la base', async () => {
    resolved(true);
    await saveCatalogPart({ ...line, purchase_price: 50, sale_price: 30, margin_value: -40 });
    expect(update).toHaveBeenCalledWith(expect.objectContaining({ sale_price: 30, margin_value: null }));
  });
});
