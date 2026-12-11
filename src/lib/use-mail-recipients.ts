import { useState } from 'react';
import type { ContactValues } from '@/lib/send-links';

const VALID_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MAX_EXTRAS = 3;

/**
 * Destinataires d'un envoi : l'e-mail principal, les autres contacts de la fiche client (cochés
 * d'office pour une facture ou une relance quand ils sont « en copie des factures et relances »)
 * et des adresses ajoutées juste pour cet envoi.
 */
export function useMailRecipients(contact: ContactValues, billingCopy: boolean) {
  const others = contact.others ?? [];
  const [main, setMain] = useState(true);
  const [checked, setChecked] = useState<boolean[]>(() =>
    others.map((other) => billingCopy && other.billing_copy),
  );
  const [extras, setExtras] = useState<string[]>([]);

  const mainEmail = contact.email.trim();
  const chosen = [
    ...(main && mainEmail ? [mainEmail] : []),
    ...others.filter((_, index) => checked[index]).map((other) => other.email.trim()),
    ...extras.map((extra) => extra.trim()).filter(Boolean),
  ];
  const seen = new Set<string>();
  const recipients = chosen.filter((email) => {
    const key = email.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  return {
    others,
    main,
    setMain,
    checked,
    toggle: (index: number, value: boolean) =>
      setChecked((current) => current.map((item, i) => (i === index ? value : item))),
    extras,
    setExtras,
    /** Adresses choisies, sans doublon : la première reçoit le mail, les autres en copie. */
    recipients,
    valid: recipients.length > 0 && recipients.every((email) => VALID_EMAIL.test(email)),
    /** Choix fait avec plus qu'un seul e-mail principal (la liste à cocher s'affiche). */
    withList: others.length > 0 || extras.length > 0,
  };
}

export type MailRecipientsState = ReturnType<typeof useMailRecipients>;
