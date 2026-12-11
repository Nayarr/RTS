/** Autre e-mail de contact du client (fiche client). */
export interface EmailContact {
  label: string;
  email: string;
  /** Coché d'office pour une facture ou une relance. */
  billing_copy: boolean;
}

export interface ContactValues {
  email: string;
  phone: string;
  /** Autres e-mails de contact (comptabilité…), à cocher à l'envoi. */
  others?: EmailContact[] | undefined;
}

export interface SendLinkMessage {
  subject: string;
  body: string;
  sms: string;
}

/**
 * Liens d'envoi : messagerie de l'ordinateur, Gmail, Outlook web, SMS (depuis un téléphone).
 * senderEmail : compte Gmail de l'atelier, ouvert directement si plusieurs comptes sont connectés.
 */
export function sendLinks(
  message: SendLinkMessage,
  contact: ContactValues,
  senderEmail?: string | null,
  /** Adresses en copie (autres contacts cochés). */
  cc: string[] = [],
) {
  const email = contact.email.trim();
  const copies: Record<string, string> = cc.length ? { cc: cc.join(',') } : {};
  const phone = contact.phone.replace(/[^\d+]/g, '');
  const query = (params: Record<string, string>) =>
    new URLSearchParams(params).toString().replace(/\+/g, '%20');
  return {
    mailto: `mailto:${encodeURIComponent(email).replace(/%40/g, '@')}?${query({ ...copies, subject: message.subject, body: message.body })}`,
    gmail: `https://mail.google.com/mail/?${query({
      ...(senderEmail?.trim() ? { authuser: senderEmail.trim() } : {}),
      view: 'cm',
      fs: '1',
      to: email,
      ...copies,
      su: message.subject,
      body: message.body,
    })}`,
    outlook: `https://outlook.office.com/mail/deeplink/compose?${query({ to: email, ...copies, subject: message.subject, body: message.body })}`,
    sms: `sms:${phone}?${query({ body: message.sms })}`,
  };
}
