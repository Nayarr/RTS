import { useState } from 'react';
import { Send } from 'lucide-react';
import { toast } from 'sonner';
import { SendLinkDialog } from '@/components/SendLinkDialog';
import type { ContactValues, SendLinkMessage } from '@/lib/send-links';
import { Button } from '@/components/ui/button';
import {
  fetchClientContact,
  publicDocumentUrl,
  updateClientContact,
  type ClientContact,
} from '@/features/documents/client-contact';
import { canEditClients } from '@/features/auth/roles';
import { useProfile } from '@/features/auth/useProfile';
import { formatDate } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { fetchSettings } from '@/features/settings/api';
import { fetchQuote, shareQuote, type QuoteOverview } from '../api';
import { quoteShareMessage } from '../domain';
import { quotePdfFile } from '../quote-attachment';
import { useQuoteMutation } from '../hooks';

interface Prepared {
  number: string | null;
  link: string;
  message: SendLinkMessage;
  senderEmail: string | null;
  contact: ContactValues;
}

/** « Envoyer au client » : lien à signer en ligne, message prêt pour e-mail ou SMS. */
export function ShareQuoteButton({ quote, disabled }: { quote: QuoteOverview; disabled: boolean }) {
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const { data: profile } = useProfile();

  const share = useQuoteMutation(async () => {
    const token = await shareQuote(quote.id);
    const [settings, contact] = await Promise.all([
      fetchSettings(),
      quote.client_id
        ? fetchClientContact(quote.client_id)
        : Promise.resolve<ClientContact>({ email: null, phone: null }),
    ]);
    // Numéro attribué à l'envoi : repris dans le message.
    const sent = (await fetchQuote(quote.id))?.quote;
    const number = sent?.number ?? quote.number;
    if (quote.valid_until && quote.valid_until < todayIso() && sent?.valid_until) {
      toast.info(
        `Devis expiré : nouvelle validité jusqu’au ${formatDate(sent.valid_until)}. Vérifie les prix.`,
      );
    }
    const link = publicDocumentUrl(token);
    setPrepared({
      number,
      link,
      message: quoteShareMessage({ number, plate: quote.plate }, link, settings.company),
      senderEmail: settings.company.email,
      contact: { email: contact.email ?? '', phone: contact.phone ?? '', others: contact.others },
    });
  }, null);

  const saveContact = (contact: ContactValues) => {
    if (!quote.client_id) return;
    // Comptable : coordonnées utilisées pour cet envoi, la fiche client reste telle quelle
    if (!canEditClients(profile?.role)) return;
    updateClientContact(quote.client_id, {
      email: contact.email.trim() || null,
      phone: contact.phone.trim() || null,
    }).then(
      () => toast.success('Coordonnées du client enregistrées'),
      () => toast.error('Coordonnées non enregistrées'),
    );
  };

  return (
    <>
      <Button
        variant="outline"
        disabled={disabled || share.isPending}
        onClick={() => share.mutate(undefined)}
      >
        <Send /> Envoyer au client (lien à signer)
      </Button>
      {prepared && (
        <SendLinkDialog
          title={`Devis ${prepared.number ?? ''} prêt à envoyer`}
          intro="Le client pourra consulter le devis et l’accepter en signant, sans compte."
          link={prepared.link}
          linkLabel="Consulter et signer le devis"
          message={prepared.message}
          senderEmail={prepared.senderEmail}
          mailCategory="billing"
          contact={prepared.contact}
          onContactSave={saveContact}
          attachments={{
            label: `le devis ${prepared.number ?? ''} (PDF)`,
            load: async () => [await quotePdfFile(quote.id)],
          }}
          onClose={() => setPrepared(null)}
        />
      )}
    </>
  );
}
