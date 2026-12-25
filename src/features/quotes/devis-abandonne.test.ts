import { beforeEach, describe, expect, it, vi } from 'vitest';
import { searchSections } from '@/features/search/sections';
import { abandonQuote, restoreQuote, type QuoteStatus } from './api';
import {
  abandonReasonError,
  canAbandonQuote,
  canDeleteQuote,
  isQuoteLocked,
  isQuoteOpen,
  isQuoteSent,
  matchesQuoteFilter,
  quoteAcceptanceRate,
  quoteDisplayStatus,
  quoteStatusMeta,
} from './domain';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));

const ABANDONED = '2027-05-04T09:00:00Z';
const quote = (
  status: QuoteStatus,
  abandoned_at: string | null = null,
  created_at = '2027-05-01T09:00:00Z',
) => ({
  status,
  abandoned_at,
  created_at,
  number: 'DV00001' as string | null,
  order_created: false,
  repair_order_number: null,
});

describe('devis abandonné', () => {
  it('statut affiché « Abandonné », quel que soit le statut gardé', () => {
    for (const status of ['in_progress', 'sent', 'accepted', 'refused'] as const) {
      expect(quoteDisplayStatus(quote(status, ABANDONED))).toBe('abandoned');
    }
    expect(quoteDisplayStatus({ ...quote('accepted', ABANDONED), order_created: true })).toBe('abandoned');
    expect(quoteStatusMeta('abandoned').label).toBe('Abandonné');
    expect(quoteDisplayStatus(quote('accepted'))).toBe('accepted');
  });

  it('sort des filtres actifs, y compris « Tous » et « Sans OR »', () => {
    const abandoned = quote('accepted', ABANDONED);
    for (const filter of ['all', 'no_order', 'accepted', 'converted', 'sent'] as const) {
      expect(matchesQuoteFilter(abandoned, filter)).toBe(false);
    }
    expect(matchesQuoteFilter(abandoned, 'abandoned')).toBe(true);
    expect(matchesQuoteFilter(quote('accepted'), 'all')).toBe(true);
    expect(matchesQuoteFilter(quote('accepted'), 'no_order')).toBe(true);
    expect(matchesQuoteFilter(quote('accepted'), 'abandoned')).toBe(false);
  });

  it('ne compte ni en attente, ni à reprendre, ni dans le taux d’acceptation', () => {
    expect(isQuoteSent(quote('sent', ABANDONED))).toBe(false);
    expect(isQuoteOpen(quote('sent', ABANDONED))).toBe(false);
    expect(isQuoteOpen(quote('sent'))).toBe(true);
    const list = [quote('accepted'), quote('refused'), quote('accepted', ABANDONED), quote('sent')];
    expect(quoteAcceptanceRate(list, '2027-04-01')).toBe(50);
    expect(quoteAcceptanceRate(list, '2027-05-02')).toBeNull();
    expect(quoteAcceptanceRate([quote('accepted', ABANDONED)], '2027-04-01')).toBeNull();
  });

  it('figé ; seul un brouillon sans numéro se supprime, les autres s’abandonnent', () => {
    expect(isQuoteLocked({ ...quote('sent', ABANDONED), merged_into_repair_order_id: null })).toBe(true);
    expect(canDeleteQuote({ ...quote('in_progress'), number: null })).toBe(true);
    expect(canAbandonQuote({ ...quote('in_progress'), number: null })).toBe(false);
    expect(canDeleteQuote(quote('in_progress'))).toBe(false);
    for (const status of ['in_progress', 'sent', 'accepted', 'refused'] as const) {
      expect(canAbandonQuote(quote(status))).toBe(true);
      expect(canAbandonQuote(quote(status, ABANDONED))).toBe(false);
    }
  });

  it('raison obligatoire, 500 caractères au plus', () => {
    expect(abandonReasonError('  \n')).toBe('Indique la raison de l’abandon');
    expect(abandonReasonError('a'.repeat(501))).toMatch(/500/);
    expect(abandonReasonError(' Camion vendu ')).toBeNull();
  });

  it('recherche globale : libellé « Abandonné »', () => {
    const sections = searchSections({
      repair_orders: [],
      clients: [],
      vehicles: [],
      invoices: [],
      quotes: [{ id: 'q1', plate: null, client_name: 'Dupont', ...quote('accepted', ABANDONED) }],
    });
    expect(JSON.stringify(sections)).toContain('Abandonné');
  });
});

describe('appels à la base', () => {
  beforeEach(() => {
    rpc.mockReset();
  });

  it('abandon avec la raison nettoyée, puis reprise', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    await abandonQuote('q1', '  Camion vendu ');
    expect(rpc).toHaveBeenCalledWith('abandon_quote', {
      p_quote_id: 'q1',
      p_reason: 'Camion vendu',
    });
    await restoreQuote('q1');
    expect(rpc).toHaveBeenLastCalledWith('restore_quote', { p_quote_id: 'q1' });
  });

  it('refus de la base transmis', async () => {
    const error = { message: 'Ce devis est déjà abandonné' };
    rpc.mockResolvedValue({ data: null, error });
    await expect(abandonQuote('q1', 'Test')).rejects.toBe(error);
  });
});
