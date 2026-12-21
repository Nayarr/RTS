import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchQuotes } from '@/features/quotes/api';
import { fetchBillableOrders, fetchCreditNotes } from './api';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from } }));

/** Table de 1 200 lignes ; comme l'API, jamais plus de 1000 par requête. */
function bigTable() {
  const rows = Array.from({ length: 1200 }, (_, id) => ({ id, invoice: {} }));
  const query = (first: number, last: number) => ({
    ...Object.fromEntries(
      ['select', 'order', 'neq', 'not'].map((method) => [method, () => query(first, last)]),
    ),
    limit: (count: number) => query(0, count - 1),
    range: (start: number, end: number) => query(start, end),
    then: (resolve: (value: unknown) => unknown) =>
      Promise.resolve({ data: rows.slice(first, Math.min(last + 1, first + 1000)), error: null }).then(
        resolve,
      ),
  });
  return query(0, 999);
}

describe('listes de plus de 1000 lignes', () => {
  beforeEach(() => from.mockReset().mockImplementation(bigTable));

  it.each([
    ['OR à facturer', fetchBillableOrders],
    ['avoirs', fetchCreditNotes],
    ['devis', fetchQuotes],
  ])('%s : toutes les lignes', async (_label, fetchList) => {
    expect(await fetchList()).toHaveLength(1200);
  });
});
