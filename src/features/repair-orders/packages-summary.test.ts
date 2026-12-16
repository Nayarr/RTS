import { describe, expect, it } from 'vitest';
import { formatVatRate, packagesTotals, type PackagesSummaryData } from './packages-summary';

const summary = (overrides: Partial<PackagesSummaryData> = {}): PackagesSummaryData => ({
  items: [
    { name: 'Remplacement barre de direction', price: 180 },
    { name: 'Remplacement kit accessoires', price: 270 },
  ],
  tasks: [],
  vat_rate: 20,
  ...overrides,
});

describe('forfaits de l’OR : total à signer', () => {
  it('tout au forfait : somme des prix, TVA et TTC', () => {
    expect(packagesTotals(summary())).toEqual({ ht: 450, vat: 90, ttc: 540 });
  });

  it('déplacement du dépannage compté dans le total', () => {
    expect(packagesTotals(summary(), 130)).toEqual({ ht: 580, vat: 116, ttc: 696 });
  });

  it('une tâche au temps passé : pas de total', () => {
    expect(packagesTotals(summary({ tasks: ['Bruit au freinage'] }))).toBeNull();
  });

  it('aucun forfait : pas de total', () => {
    expect(packagesTotals(summary({ items: [] }))).toBeNull();
  });

  it('client exonéré : TTC égal au HT', () => {
    expect(packagesTotals(summary({ vat_rate: 0 }))).toEqual({ ht: 450, vat: 0, ttc: 450 });
  });

  it('TVA arrondie au centime', () => {
    expect(packagesTotals(summary({ items: [{ name: 'Forfait', price: 99.99 }] }))).toEqual({
      ht: 99.99,
      vat: 20,
      ttc: 119.99,
    });
  });

  it('taux affiché à la française', () => {
    expect(formatVatRate(20)).toBe('20 %');
    expect(formatVatRate(5.5)).toBe('5,5 %');
  });
});
