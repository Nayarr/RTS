import { loadPdfContext } from '@/features/documents/pdf-context';
import { publicDocumentUrl } from '@/features/documents/client-contact';
import { fetchFileUrls } from '@/features/files/api';
import { fetchMailSettings, sendMail } from '@/lib/mail';
import { bodyWithoutLink } from '@/lib/mail-text';
import { fetchParkingDocument, requestParkingSignature } from './api';
import { parkingSignatureMessage } from './messages';
import { buildParkingPdf } from './pdf';

export const SIGN_LABEL = 'Relire et signer le contrat';

/** PDF du bureau : logo des réglages et signature du client une fois le contrat signé. */
export async function parkingPdf(id: string, signatureFileId: string | null) {
  const [contract, { logo }, urls] = await Promise.all([
    fetchParkingDocument(id),
    loadPdfContext(),
    signatureFileId ? fetchFileUrls([signatureFileId]) : null,
  ]);
  return buildParkingPdf(contract, {
    logo,
    signatureUrl: (signatureFileId && urls?.[signatureFileId]) || null,
  });
}

/**
 * Envoi dès la création : e-mail avec le contrat joint et le lien de signature.
 * false : l'appli n'envoie pas les e-mails elle-même (réglage), le message s'ouvre alors sur la fiche.
 */
export async function sendParkingContract(id: string, email: string): Promise<boolean> {
  const settings = await fetchMailSettings();
  if (!settings.enabled || !email.trim()) return false;
  const [contract, request, pdf] = await Promise.all([
    fetchParkingDocument(id),
    requestParkingSignature(id),
    parkingPdf(id, null),
  ]);
  const url = publicDocumentUrl(request.token ?? '');
  const message = parkingSignatureMessage(contract, url);
  await sendMail({
    category: 'signature',
    to: email,
    subject: message.subject,
    text: bodyWithoutLink(message.body, url),
    link: { label: SIGN_LABEL, url },
    attachments: [pdf],
    // Une demande, un e-mail : pas de doublon si l'envoi est relancé
    idempotencyKey: request.id,
  });
  return true;
}
