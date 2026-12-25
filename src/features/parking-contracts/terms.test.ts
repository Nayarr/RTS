import { describe, expect, it } from 'vitest';
import { parkingTerms, type ParkingTermsInput } from './terms';

const input: ParkingTermsInput = {
  individual: false,
  duration_months: null,
  deposit: 0,
  lessor: { legal_name: 'RTS', address: '19 rue du Test, 95190 Goussainville', email: 'contact@rts.test' },
  mediator: 'Médiateur Test, 1 rue de Paris',
};
const text = (patch: Partial<ParkingTermsInput>) =>
  parkingTerms({ ...input, ...patch })
    .flatMap((article) => [article.title, ...article.paragraphs])
    .join('\n');

describe('conditions générales du parking', () => {
  it('professionnel : préavis, pénalités et indemnité de 40 €, pas de rétractation', () => {
    const terms = text({});
    expect(terms).toContain('reconduit tacitement');
    expect(terms).toContain('15 jours avant une échéance');
    expect(terms).toContain('quarante euros (40 €)');
    expect(terms).toContain('dix (10) points');
    expect(terms).not.toContain('rétractation');
    expect(terms).not.toContain('médiateur');
  });

  it('particulier : résiliation libre, rétractation, médiateur, aucune pénalité', () => {
    const terms = text({ individual: true });
    expect(terms).toContain('à tout moment, sans motif ni frais');
    expect(terms).toContain('quatorze (14) jours');
    expect(terms).toContain('Médiateur Test');
    expect(terms).toContain('Formulaire de rétractation');
    expect(terms).not.toContain('40 €');
    expect(terms).not.toContain('points de pourcentage');
    expect(terms).not.toContain('due en entier');
  });

  it.each([true, false])('durée fixée (particulier : %s) : aucune reconduction', (individual) => {
    const terms = text({ individual, duration_months: 3 });
    expect(terms).toContain('durée ferme de 3 mois');
    expect(terms).toContain('n’est pas reconduit tacitement');
    expect(terms).not.toContain('est reconduit tacitement');
    expect(terms).not.toContain('Résilier le contrat');
  });

  it('dépôt de garantie : montant ou absence', () => {
    expect(text({})).toContain('Aucun dépôt de garantie');
    expect(text({ deposit: 200 })).toMatch(/200,00\s€/);
  });
});
