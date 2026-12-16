import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, MessageSquare } from 'lucide-react';
import { toast } from 'sonner';
import { SendLinkDialog } from '@/components/SendLinkDialog';
import { Button } from '@/components/ui/button';
import {
  fetchClientContact,
  publicDocumentUrl,
  updateClientContact,
} from '@/features/documents/client-contact';
import { canEditClients } from '@/features/auth/roles';
import { useProfile } from '@/features/auth/useProfile';
import { clientMessage } from '@/features/repair-orders/client-messages';
import { formatDate } from '@/features/repair-orders/constants';
import { repairOrdersKey } from '@/features/repair-orders/hooks';
import { fetchSettings } from '@/features/settings/api';
import type { ContactValues, SendLinkMessage } from '@/lib/send-links';
import { cn } from '@/lib/utils';
import { shareInvoice, type InvoiceOverview } from './api';
import { invoiceShareMessage } from './domain';
import { invoiceKey } from './hooks';
import { invoicePdfFile } from './invoice-attachment';
import {
  CHANNEL_LABELS,
  INVOICE_MESSAGE_LABELS,
  SENT_MESSAGE_LABELS,
  fetchInvoiceClientMessages,
  invoiceMessageChoices,
  recordInvoiceClientMessage,
  suggestedInvoiceMessage,
  type InvoiceMessageType,
} from './invoice-client-messages';

interface Prepared {
  type: InvoiceMessageType;
  message: SendLinkMessage;
  /** Lien de la facture (« Facture disponible ») : bouton dans l'e-mail envoyé par l'appli. */
  link: string | null;
  senderEmail: string | null;
  contact: ContactValues;
}

/**
 * « Informer le client » sur la facture, comme sur l'OR : « Facture disponible » (lien de la facture,
 * PDF joint) et « Véhicule prêt ». Les messages déjà partis depuis la facture ou ses OR sont rappelés.
 * Brouillon : carte grisée, rien ne part avant l'émission.
 */
export function InvoiceClientMessagesCard({ invoice }: { invoice: InvoiceOverview }) {
  const queryClient = useQueryClient();
  const issued = invoice.status !== 'draft';
  const orderIds = invoice.repair_order_ids;
  const sentKey = [...invoiceKey(invoice.id), 'client-messages'];
  const sent = useQuery({
    queryKey: sentKey,
    queryFn: () => fetchInvoiceClientMessages(invoice.id, orderIds),
  });
  const messages = sent.data ?? [];
  const choices = invoiceMessageChoices(orderIds.length > 0, messages);
  const suggestion = suggestedInvoiceMessage(issued, messages, invoice.id);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  const { data: profile } = useProfile();

  const prepare = useMutation({
    mutationFn: async (type: InvoiceMessageType) => {
      const [settings, contact] = await Promise.all([fetchSettings(), fetchClientContact(invoice.client_id)]);
      let link: string | null = null;
      let message: SendLinkMessage;
      if (type === 'invoice_link') {
        link = publicDocumentUrl(await shareInvoice(invoice.id));
        message = invoiceShareMessage(invoice, link, settings.company, false);
      } else {
        message = clientMessage(
          'vehicle_ready',
          { plate: invoice.vehicle_label ?? '', quoteLink: null },
          settings.company,
        );
      }
      setPrepared({
        type,
        message,
        link,
        senderEmail: settings.company.email,
        contact: { email: contact.email ?? '', phone: contact.phone ?? '', others: contact.others },
      });
    },
    onError: () => toast.error('Message impossible à préparer'),
  });

  const record = useMutation({
    mutationFn: (input: Parameters<typeof recordInvoiceClientMessage>[0]) =>
      recordInvoiceClientMessage(input),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: sentKey }),
        queryClient.invalidateQueries({ queryKey: repairOrdersKey }),
      ]),
    onError: () => toast.error('Envoi non enregistré dans l’historique'),
  });

  const saveContact = (contact: ContactValues) => {
    // Comptable : coordonnées utilisées pour cet envoi, la fiche client reste telle quelle
    if (!canEditClients(profile?.role)) return;
    updateClientContact(invoice.client_id, {
      email: contact.email.trim() || null,
      phone: contact.phone.trim() || null,
    }).then(
      () => toast.success('Coordonnées du client enregistrées'),
      () => toast.error('Coordonnées non enregistrées'),
    );
  };

  return (
    <section
      data-slot="card"
      className={cn('card', !issued && 'opacity-60')}
      aria-labelledby="invoice-client-messages"
    >
      <div className="card-h">
        <h2 className="h2" id="invoice-client-messages">
          Informer le client
        </h2>
        <span className="hint">par e-mail ou SMS</span>
      </div>
      <div className="card-b col gap-2">
        {choices.map((type) => (
          <Button
            key={type}
            variant={type === suggestion ? 'default' : 'outline'}
            className="w-full justify-start"
            disabled={!issued || prepare.isPending}
            onClick={() => prepare.mutate(type)}
          >
            <MessageSquare />
            {INVOICE_MESSAGE_LABELS[type]}
          </Button>
        ))}
        {messages.length > 0 && (
          <ul aria-label="Messages déjà envoyés" className="col gap-1.5">
            {messages.map((message) => (
              <li key={message.id} className="row top gap-2 rounded-[7px] bg-head px-2.5 py-2 text-[12.5px]">
                <Check className="mt-0.5 size-3.5 shrink-0 text-[#215340]" aria-hidden />
                <span className="hint">
                  {SENT_MESSAGE_LABELS[message.message_type]} · envoyé le {formatDate(message.sent_at)} par{' '}
                  {CHANNEL_LABELS[message.channel]}
                  {message.invoice_id !== invoice.id && ' (depuis l’OR)'}
                </span>
              </li>
            ))}
          </ul>
        )}
        {!issued ? (
          <p className="hint">Émets la facture pour l’envoyer.</p>
        ) : (
          suggestion && (
            <p className="hint">
              Suggestion : « {INVOICE_MESSAGE_LABELS[suggestion]} » (en vert), avec le lien de la facture à
              régler.
            </p>
          )
        )}
      </div>

      {prepared && (
        <SendLinkDialog
          title={INVOICE_MESSAGE_LABELS[prepared.type]}
          intro={
            prepared.type === 'invoice_link'
              ? 'Le client pourra consulter et imprimer sa facture en ligne.'
              : 'Message pré-rédigé, à envoyer au client.'
          }
          message={prepared.message}
          link={prepared.link ?? undefined}
          linkLabel="Consulter la facture"
          senderEmail={prepared.senderEmail}
          mailCategory={prepared.type === 'invoice_link' ? 'billing' : 'workshop'}
          contact={prepared.contact}
          billingCopy={prepared.type === 'invoice_link'}
          onContactSave={saveContact}
          attachments={
            prepared.type === 'invoice_link'
              ? {
                  label: `la facture ${invoice.number ?? ''} (PDF)`,
                  load: async () => [await invoicePdfFile(invoice.id)],
                }
              : undefined
          }
          onSend={(channel, contact, providerMessageId) =>
            record.mutate({
              invoiceId: invoice.id,
              type: prepared.type,
              channel,
              recipient: (channel === 'email' ? contact.email : contact.phone).trim() || null,
              message: prepared.message,
              providerMessageId,
            })
          }
          onClose={() => setPrepared(null)}
        />
      )}
    </section>
  );
}
