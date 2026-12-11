import type { EmailContact } from '@/lib/send-links';
import { supabase } from '@/lib/supabase';

/** Lien public d'un document (devis à signer, facture), ouvert par le client sans compte. */
export const publicDocumentUrl = (token: string) => `${window.location.origin}/d/${token}`;

export interface ClientContact {
  email: string | null;
  phone: string | null;
  /** Autres e-mails de contact (lecture seule ici : ils se modifient sur la fiche client). */
  others?: EmailContact[];
}

/** Autres e-mails de contact enregistrés (colonne JSON) : seulement les entrées complètes. */
export function emailContacts(value: unknown): EmailContact[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry: unknown) => {
    if (!entry || typeof entry !== 'object') return [];
    const { label, email, billing_copy } = entry as Record<string, unknown>;
    return typeof label === 'string' && typeof email === 'string'
      ? [{ label, email, billing_copy: billing_copy === true }]
      : [];
  });
}

/** Adresses en copie des factures et relances (sans l'e-mail principal). */
export const billingCopies = (contact: { email?: string | null; others?: EmailContact[] | undefined }) => {
  const main = (contact.email ?? '').trim().toLowerCase();
  return [
    ...new Set(
      (contact.others ?? [])
        .filter((other) => other.billing_copy)
        .map((other) => other.email.trim().toLowerCase())
        .filter((email) => email && email !== main),
    ),
  ];
};

export async function fetchClientContact(clientId: string): Promise<ClientContact> {
  const { data, error } = await supabase
    .from('clients')
    .select('email, phone, other_emails')
    .eq('id', clientId)
    .single();
  if (error) throw error;
  return { email: data.email, phone: data.phone, others: emailContacts(data.other_emails) };
}

/** Coordonnées saisies à l'envoi : gardées sur la fiche client (reprises partout ensuite). */
export async function updateClientContact(clientId: string, contact: ClientContact) {
  const { error } = await supabase
    .from('clients')
    .update({ email: contact.email, phone: contact.phone })
    .eq('id', clientId);
  if (error) throw error;
}
