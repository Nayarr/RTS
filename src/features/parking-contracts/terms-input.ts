import type { CompanySettings } from '@/features/settings/api';
import { parkingTerms } from './terms';

/** Clauses du contrat d'après les réglages de l'entreprise et le type de client. */
export const termsFor = (
  company: CompanySettings,
  contract: { individual: boolean; duration_months: number | null; deposit: number },
) =>
  parkingTerms({
    ...contract,
    lessor: {
      legal_name: company.legal_name,
      address: `${company.address_line}, ${company.postal_code} ${company.city}`,
      email: company.email,
    },
    mediator: company.consumer_mediator,
  });

/** Mentions qui manquent pour un contrat complet (réglages et fiche client). */
export function missingMentions(
  company: CompanySettings,
  client: {
    kind: string | null;
    billing_address?: string | null;
    siret?: string | null;
    country?: string | null;
  } | null,
): string[] {
  const missing: string[] = [];
  if (!company.siret || !company.legal_form || !company.rcs)
    missing.push('Réglages › Entreprise : forme juridique, SIRET ou RCS');
  if (client && !client.billing_address?.trim()) missing.push('Fiche client : adresse');
  if (client?.kind === 'pro' && !client.siret && (client.country ?? 'FR') === 'FR')
    missing.push('Fiche client : SIRET');
  if (client?.kind === 'individual' && !company.consumer_mediator.trim())
    missing.push('Réglages › Entreprise : médiateur de la consommation (obligatoire pour un particulier)');
  return missing;
}
