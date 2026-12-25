import type { SendLinkMessage } from '@/lib/send-links';
import type { ParkingDocumentData } from './api';
import { longDate, placesLabel, placesOf } from './domain';

type Summary = Pick<
  ParkingDocumentData,
  'number' | 'revision' | 'lessor' | 'lines' | 'start_date' | 'fixed_end' | 'effective_on' | 'site_address'
>;

const signatureOf = ({ lessor }: Summary) =>
  [lessor.legal_name, `${lessor.address_line}, ${lessor.postal_code} ${lessor.city}`, lessor.email]
    .filter(Boolean)
    .join('\n');

const documentName = (contract: Summary) =>
  contract.revision > 1
    ? `avenant au contrat de location de parking ${contract.number}`
    : `contrat de location de parking ${contract.number}`;

const periodText = (contract: Summary) => {
  if (contract.revision > 1) return `applicable à partir du ${longDate(contract.effective_on)}`;
  return contract.fixed_end
    ? `du ${longDate(contract.start_date)} au ${longDate(contract.fixed_end)}`
    : `à partir du ${longDate(contract.start_date)}, reconduit de mois en mois`;
};

/** Envoi à la création : contrat en pièce jointe et lien pour le signer (valable 7 jours). */
export function parkingSignatureMessage(contract: Summary, link: string): SendLinkMessage {
  const name = documentName(contract);
  return {
    subject: `${name.charAt(0).toUpperCase()}${name.slice(1)} à signer · ${contract.lessor.legal_name}`,
    body:
      `Bonjour,\n\nVoici votre ${name} : ${placesLabel(placesOf(contract.lines))} de parking, ` +
      `${contract.site_address.replace(/\s*\n\s*/g, ', ')}, ${periodText(contract)}.\n` +
      `Vous pouvez le relire et le signer en ligne, sans créer de compte :\n\n${link}\n\n` +
      `Le lien est valable 7 jours.\n\nCordialement,\n${signatureOf(contract)}`,
    sms: `Bonjour, merci de signer votre ${name} ${contract.lessor.legal_name} : ${link}`,
  };
}

/** Exemplaire du client : lien permanent (relire, télécharger) et PDF joint. */
export function parkingCopyMessage(contract: Summary, link: string): SendLinkMessage {
  const name = documentName(contract);
  return {
    subject: `Votre ${name} · ${contract.lessor.legal_name}`,
    body:
      `Bonjour,\n\nVoici votre exemplaire du ${name}. Vous pouvez le consulter et le télécharger ` +
      `à tout moment :\n\n${link}\n\nCordialement,\n${signatureOf(contract)}`,
    sms: `Votre ${name} ${contract.lessor.legal_name} : ${link}`,
  };
}
