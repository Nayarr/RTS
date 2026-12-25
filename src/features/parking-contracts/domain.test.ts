import { describe, expect, it } from 'vitest';
import {
  addMonths,
  contractStatus,
  fixedEnd,
  longDate,
  periodAt,
  periodIndex,
  plannedInvoices,
  suggestedEnd,
} from './domain';
import { emptyLine, parseLines } from './lines';

describe('périodes', () => {
  it('garde le jour de départ après un mois court', () => {
    expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
    expect(addMonths('2027-01-31', 2)).toBe('2027-03-31');
    expect(addMonths('2027-11-15', 3)).toBe('2028-02-15');
    expect(periodAt('2027-01-10', 0)).toEqual({ from: '2027-01-10', to: '2027-02-09' });
  });

  it('retrouve la période en cours', () => {
    expect(periodIndex('2027-01-31', '2027-02-27')).toBe(0);
    expect(periodIndex('2027-01-31', '2027-02-28')).toBe(1);
    expect(periodIndex('2027-05-01', '2027-01-01')).toBe(0);
  });

  it('calcule la fin et les factures d’une durée fixée', () => {
    expect(fixedEnd('2027-01-10', 3)).toBe('2027-04-09');
    expect(plannedInvoices('2027-01-10', 5, '2027-01-01')).toMatchObject({ more: 2 });
    expect(plannedInvoices('2027-01-10', 2, '2027-01-10').periods).toHaveLength(2);
    // Déjà commencé : les mois passés ne sont pas facturés
    expect(plannedInvoices('2027-01-10', null, '2027-03-12').periods[0]?.from).toBe('2027-03-10');
  });

  it('écrit le premier du mois', () => {
    expect(longDate('2027-03-01')).toBe('1er mars 2027');
  });
});

describe('fin proposée', () => {
  const contract = {
    start_date: '2027-01-10',
    duration_months: null,
    client_kind: 'pro' as const,
    end_date: null,
  };
  it('pro : respecte les 15 jours de préavis', () => {
    expect(suggestedEnd(contract, '2027-01-20')).toBe('2027-02-09');
    expect(suggestedEnd(contract, '2027-02-05')).toBe('2027-03-09');
  });
  it('particulier : fin du mois en cours, à tout moment', () => {
    expect(suggestedEnd({ ...contract, client_kind: 'individual' }, '2027-02-05')).toBe('2027-02-09');
  });
  it('pas commencé : la veille du début', () => {
    expect(suggestedEnd(contract, '2027-01-01')).toBe('2027-01-09');
  });
});

describe('saisie des places', () => {
  it('accepte plusieurs prix et la virgule', () => {
    const lines = [
      { ...emptyLine(), quantity: '1', unit_price: '100' },
      { ...emptyLine(), label: ' Fond ', quantity: '2', unit_price: '250,50' },
    ];
    expect(parseLines(lines)).toEqual([
      { label: '', quantity: 1, unit_price: 100 },
      { label: 'Fond', quantity: 2, unit_price: 250.5 },
    ]);
  });
  it.each([
    ['0', '100'],
    ['1,5', '100'],
    ['1', ''],
    ['1', '0'],
    ['1', '10,123'],
  ])('refuse %s place à « %s »', (quantity, unit_price) => {
    expect(parseLines([{ ...emptyLine(), quantity, unit_price }])).toBeNull();
  });
});

it('donne l’état du contrat', () => {
  const base = {
    status: 'active' as const,
    drafts: 0,
    end_on: null,
    start_date: '2027-01-01',
    withdrawn_at: null,
  };
  expect(contractStatus(base).label).toBe('En cours');
  expect(contractStatus({ ...base, drafts: 1 }).label).toBe('Facture à valider');
  expect(contractStatus({ ...base, status: 'ended', end_on: '2026-12-31' }).label).toBe('Annulé');
});
