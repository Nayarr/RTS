import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createMiscLine,
  deleteMiscLine,
  fetchMiscLines,
  reorderMiscLines,
  updateMiscLine,
  type MiscLine,
} from '@/features/catalogs/api';
import { miscLineFromForm, miscLineSchema, miscLineToForm } from '@/features/catalogs/schemas';
import { hasMiscLine, newLineFromMisc } from './misc-lines';

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from, rpc } }));

/** Requête Supabase simulée : chaque étape renvoie la requête, attendue pour le résultat. */
function query(result: { data?: unknown; error?: unknown }) {
  const answer = Promise.resolve({ data: null, error: null, ...result });
  const steps = ['select', 'order', 'single', 'insert', 'update', 'delete', 'eq'] as const;
  const built = Object.assign(answer, {}) as typeof answer & Record<(typeof steps)[number], typeof from>;
  for (const step of steps) built[step] = vi.fn(() => built);
  return built;
}

const row = (overrides: Partial<MiscLine> = {}): MiscLine => ({
  id: 'm1',
  label: 'Carburant',
  unit_price: null,
  quantity: 1,
  position: 1,
  is_active: true,
  is_supplies: false,
  created_at: '2027-05-03T09:00:00Z',
  updated_at: '2027-05-03T09:00:00Z',
  default_price: null,
  ...overrides,
});
const supplies = row({ id: 'm0', label: 'Fournitures et recyclage', is_supplies: true, default_price: 15 });

beforeEach(() => {
  from.mockReset();
  rpc.mockReset();
});

describe('ligne Divers → ligne du document', () => {
  it('fournitures : même type, même libellé, sans remise, au prix des Réglages', () => {
    expect(newLineFromMisc(supplies)).toEqual({
      line_type: 'consumable',
      description: 'Fournitures et recyclage',
      unit_price: 15,
      quantity: 1,
      discount_percent: 0,
    });
  });

  it('autre ligne : prix à saisir s’il est vide, remise du client laissée au document', () => {
    expect(newLineFromMisc(row({ quantity: 2 }))).toEqual({
      line_type: 'consumable',
      description: 'Carburant',
      unit_price: null,
      quantity: 2,
    });
  });

  it('reconnaît une ligne déjà sur le document', () => {
    const lines = [{ line_type: 'consumable' as const, description: 'fournitures et recyclage\nDétail' }];
    expect(hasMiscLine(lines, supplies)).toBe(true);
    expect(hasMiscLine(lines, row())).toBe(false);
    expect(hasMiscLine([{ line_type: 'text', description: 'Carburant' }], row())).toBe(false);
  });
});

describe('catalogue des lignes Divers', () => {
  const answers = (fee: number | null) =>
    from.mockImplementation((table: string) =>
      query({
        data:
          table === 'company_settings'
            ? { supplies_fee_ht: fee }
            : [
                { ...supplies, default_price: undefined },
                { ...row({ unit_price: 40 }), default_price: undefined },
              ],
      }),
    );

  it('prix des fournitures lu dans les Réglages', async () => {
    answers(18.5);
    expect((await fetchMiscLines()).map((line) => line.default_price)).toEqual([18.5, 40]);
  });

  it('montant des Réglages vide ou à 0 : prix à saisir', async () => {
    answers(0);
    expect((await fetchMiscLines())[0]?.default_price).toBeNull();
    answers(null);
    expect((await fetchMiscLines())[0]?.default_price).toBeNull();
  });

  it('libellé en double : message clair', async () => {
    from.mockReturnValue(query({ error: { code: '23505', message: 'duplicate key' } }));
    const input = { label: 'Carburant', unit_price: null, quantity: 1 };
    await expect(createMiscLine(input)).rejects.toThrow('déjà dans la liste');
    await expect(updateMiscLine('m2', input)).rejects.toThrow('déjà dans la liste');
  });

  it('rien de modifié ni supprimé : signalé', async () => {
    from.mockReturnValue(query({ data: [] }));
    await expect(updateMiscLine('m1', { is_active: false })).rejects.toThrow('réservée à la direction');
    await expect(deleteMiscLine('m0')).rejects.toThrow('désactive-la');
  });

  it('nouvel ordre envoyé à la base', async () => {
    rpc.mockResolvedValue({ error: null });
    await reorderMiscLines(['m1', 'm0']);
    expect(rpc).toHaveBeenCalledWith('reorder_misc_lines', { p_line_ids: ['m1', 'm0'] });
  });
});

describe('formulaire d’une ligne Divers', () => {
  it('prix facultatif, libellé et quantité obligatoires', () => {
    const values = miscLineToForm(null);
    expect(values).toEqual({ label: '', unit_price: '', quantity: '1' });
    expect(miscLineSchema.safeParse(values).success).toBe(false);
    const filled = { label: ' Câblage électrique ', unit_price: '', quantity: '1,5' };
    expect(miscLineSchema.safeParse(filled).success).toBe(true);
    expect(miscLineFromForm(filled)).toEqual({
      label: 'Câblage électrique',
      unit_price: null,
      quantity: 1.5,
    });
  });
});
