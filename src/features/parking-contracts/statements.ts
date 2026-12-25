import type { ParkingDocumentData } from './api';
import { addDays, longDate } from './domain';

export const documentTitle = (contract: Pick<ParkingDocumentData, 'revision'>) =>
  contract.revision > 1
    ? `Avenant n° ${contract.revision - 1} au contrat de location de parking`
    : 'Contrat de location de parking';

/** Version modifiée : ce que l'avenant remplace, et depuis quand. */
export const amendmentText = (contract: Pick<ParkingDocumentData, 'revision' | 'number' | 'effective_on'>) =>
  contract.revision > 1
    ? `Le présent avenant modifie le contrat ${contract.number}. À compter du ${longDate(contract.effective_on)}, ` +
      'il remplace les conditions particulières et générales précédentes ; la date de début du contrat est inchangée.'
    : null;

/**
 * Déclarations du client, chacune à cocher avant de signer, reprises dans le PDF.
 * `on` : jour de la signature (particulier : début demandé avant la fin des 14 jours).
 */
export function tenantStatements(contract: ParkingDocumentData, on: string): string[] {
  const statements = [
    'J’ai lu et j’accepte les conditions particulières et les conditions générales de ce contrat.',
  ];
  if (contract.tenant.kind !== 'individual')
    statements.push(`Je déclare être habilité à engager ${contract.tenant.name}.`);
  else if (contract.revision === 1 && contract.start_date < addDays(on, 14))
    statements.push(
      `Je demande que la location commence le ${longDate(contract.start_date)}, avant la fin du délai de ` +
        'rétractation de 14 jours. Si je me rétracte, les jours écoulés resteront dus.',
    );
  return statements;
}

export const durationText = (
  contract: Pick<ParkingDocumentData, 'duration_months' | 'start_date' | 'fixed_end'>,
) =>
  contract.duration_months === null
    ? 'Un mois, avec tacite reconduction de mois en mois'
    : `${contract.duration_months} mois, jusqu’au ${longDate(contract.fixed_end ?? contract.start_date)}, sans reconduction`;
