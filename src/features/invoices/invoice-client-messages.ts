import { supabase } from '@/lib/supabase';
import type { SendLinkMessage } from '@/lib/send-links';
import type { Enums } from '@/types/database';
import { CLIENT_MESSAGE_LABELS } from '@/features/repair-orders/client-messages';

type MessageType = Enums<'client_message_type'>;

/** Messages proposés sur la facture : la facture elle-même, puis le véhicule prêt (OR rattaché). */
export type InvoiceMessageType = Extract<MessageType, 'invoice_link' | 'vehicle_ready'>;

export const INVOICE_MESSAGE_LABELS: Record<InvoiceMessageType, string> = {
  invoice_link: 'Facture disponible',
  vehicle_ready: 'Véhicule prêt',
};

/** Libellé de tout message déjà envoyé (depuis la facture ou l'OR). */
export const SENT_MESSAGE_LABELS: Record<MessageType, string> = {
  ...CLIENT_MESSAGE_LABELS,
  invoice_link: 'Facture disponible',
  appointment_reminder: 'Rappel de rendez-vous',
  quote_link: 'Lien du devis',
  invoice_reminder: 'Relance de facture',
  portal_link: 'Espace client',
  upcoming_work: 'Profitez de l’immobilisation',
};

export const CHANNEL_LABELS: Record<Enums<'message_channel'>, string> = {
  email: 'e-mail',
  sms: 'SMS',
  other: 'autre',
};

export interface InvoiceSentMessage {
  id: string;
  message_type: MessageType;
  channel: Enums<'message_channel'>;
  sent_at: string;
  invoice_id: string | null;
}

/**
 * Boutons de la carte : « Facture disponible » toujours, « Véhicule prêt » seulement si la facture
 * vient d'un OR et que le message n'est pas déjà parti (il apparaît alors dans l'historique).
 */
export function invoiceMessageChoices(
  hasRepairOrder: boolean,
  sent: Pick<InvoiceSentMessage, 'message_type'>[],
): InvoiceMessageType[] {
  const readySent = sent.some((message) => message.message_type === 'vehicle_ready');
  return hasRepairOrder && !readySent ? ['invoice_link', 'vehicle_ready'] : ['invoice_link'];
}

/** Message conseillé (en vert) : la facture, dès qu'elle est émise et tant qu'elle n'est pas partie. */
export function suggestedInvoiceMessage(
  issued: boolean,
  sent: Pick<InvoiceSentMessage, 'message_type' | 'invoice_id'>[],
  invoiceId: string,
): InvoiceMessageType | null {
  if (!issued) return null;
  const invoiceSent = sent.some(
    (message) => message.message_type === 'invoice_link' && message.invoice_id === invoiceId,
  );
  return invoiceSent ? null : 'invoice_link';
}

/** Messages de la facture et de ses OR, du plus ancien au plus récent. */
export async function fetchInvoiceClientMessages(
  invoiceId: string,
  repairOrderIds: string[],
): Promise<InvoiceSentMessage[]> {
  const filters = [`invoice_id.eq.${invoiceId}`];
  if (repairOrderIds.length > 0) filters.push(`repair_order_id.in.(${repairOrderIds.join(',')})`);
  const { data, error } = await supabase
    .from('client_messages')
    .select('id, message_type, channel, sent_at, invoice_id')
    .or(filters.join(','))
    .order('sent_at');
  if (error) throw error;
  return data;
}

/** Trace l'envoi ; la base reprend le client de la facture et son OR quand il est unique. */
export async function recordInvoiceClientMessage(input: {
  invoiceId: string;
  type: InvoiceMessageType;
  channel: 'email' | 'sms';
  recipient: string | null;
  message: SendLinkMessage;
  providerMessageId?: string | undefined;
}) {
  const { error } = await supabase.from('client_messages').insert({
    invoice_id: input.invoiceId,
    message_type: input.type,
    channel: input.channel,
    recipient: input.recipient,
    subject: input.channel === 'email' ? input.message.subject : null,
    body: input.channel === 'email' ? input.message.body : input.message.sms,
    provider_message_id: input.providerMessageId ?? null,
  });
  if (error) throw error;
}
