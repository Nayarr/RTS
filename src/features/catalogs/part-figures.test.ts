import { describe, expect, it } from 'vitest';
import type { PartFigures } from './api';
import { frDate, percentLabel, riseAlert, risePercent, shortDate } from './part-figures';

const figures = (patch: Partial<PartFigures> = {}) =>
  ({
    part_id: 'p1',
    purchases_count: 6,
    last_price: 12.4,
    last_on: '2026-12-03',
    last_supplier_name: 'Distri PL',
    previous_price: 11.6,
    previous_on: '2026-11-14',
    rise_percent: 6.9,
    other_price: 11.9,
    other_supplier_name: 'Autodistribution',
    ...patch,
  }) as PartFigures;

describe('chiffres des achats', () => {
  it('dates et pourcentages à la française', () => {
    expect(frDate('2026-12-03')).toBe('03/12/2026');
    expect(shortDate('2026-12-03')).toBe('03/12');
    expect(percentLabel(6.9)).toBe('+6,9 %');
  });

  it('alerte de la maquette : hausse chez le même fournisseur, autre fournisseur moins cher', () => {
    expect(riseAlert(figures())?.replace(/\s/g, ' ')).toBe(
      'Hausse chez Distri PL : 12,40 € le 03/12, contre 11,60 € le 14/11 (+6,9 %). ' +
        'La même pièce est à 11,90 € chez Autodistribution.',
    );
  });

  it('autre fournisseur plus cher : seulement la hausse', () => {
    expect(riseAlert(figures({ other_price: 13 }))).not.toContain('La même pièce');
  });

  it('sans hausse : pas d’alerte', () => {
    expect(risePercent(figures({ rise_percent: null }))).toBeNull();
    expect(riseAlert(figures({ rise_percent: null }))).toBeNull();
    expect(riseAlert(undefined)).toBeNull();
  });
});
