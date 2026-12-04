import { describe, expect, it } from 'vitest';
import { isBeforeGoLive, issuedBeforeGoLive } from './api';

describe('mise en service : factures d’essai', () => {
  it('sans date réglée, aucune facture n’est un essai', () => {
    expect(issuedBeforeGoLive('2026-11-20T09:00:00Z', null)).toBe(false);
    expect(isBeforeGoLive('2026-11-20T09:00:00Z', null)).toBe(false);
  });

  it('jour de Paris : dimanche 23 h 30 est un essai, lundi 0 h 30 ne l’est plus', () => {
    // 29/11 23 h 30 à Paris = 22 h 30 UTC ; 30/11 0 h 30 à Paris = 29/11 23 h 30 UTC
    expect(issuedBeforeGoLive('2026-11-29T22:30:00Z', '2026-11-30')).toBe(true);
    expect(issuedBeforeGoLive('2026-11-29T23:30:00Z', '2026-11-30')).toBe(false);
  });

  it('début de la mise en service en horodatage (go_live_at)', () => {
    const goLive = '2026-11-29T23:00:00.000Z';
    expect(isBeforeGoLive('2026-11-29T22:59:59Z', goLive)).toBe(true);
    expect(isBeforeGoLive('2026-11-29T23:00:00Z', goLive)).toBe(false);
  });

  it('brouillon (sans date d’émission) : jamais un essai', () => {
    expect(issuedBeforeGoLive(null, '2026-11-30')).toBe(false);
    expect(isBeforeGoLive(undefined, '2026-11-29T23:00:00Z')).toBe(false);
  });
});
