import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { QuoteStatus } from './api';
import { quotesKey } from './hooks';

/**
 * Devis complémentaire : travaux en plus découverts sur un OR déjà commencé (devis d'origine accepté).
 * L'OR est en pause jusqu'à la réponse du client ; les lignes acceptées s'ajoutent au même OR.
 */

export type ResponseChannel = 'phone' | 'email' | 'paper';

export const RESPONSE_CHANNELS: Record<ResponseChannel, string> = {
  phone: 'Téléphone',
  email: 'E-mail',
  paper: 'Signé sur papier',
};

const CHANNEL_TEXT: Record<string, string> = {
  phone: 'par téléphone',
  email: 'par e-mail',
  paper: 'sur papier',
  online: 'en ligne',
  kiosk: 'sur la borne',
};

export const channelText = (channel: string | null | undefined) => (channel ? CHANNEL_TEXT[channel] : null);

export interface QuoteComplement {
  parentQuoteId: string;
  parentNumber: string | null;
  repairOrderId: string;
  repairOrderNumber: string | null;
  responseChannel: string | null;
  respondedByName: string | null;
  respondedAt: string | null;
  /** Photos du défaut prises par le technicien (lignes de l'OR à l'origine du devis). */
  photoFileIds: string[];
  /** Réponse ligne par ligne enregistrée ('accepted' | 'refused'), par id de ligne du devis. */
  decisions: Record<string, string>;
}

/** Rattachement d'un devis complémentaire ; null pour un devis ordinaire. */
export async function fetchQuoteComplement(quoteId: string): Promise<QuoteComplement | null> {
  const { data, error } = await supabase
    .from('quotes')
    .select(
      'parent_quote_id, complement_repair_order_id, response_channel, responded_by_name, responded_at, order:repair_orders!quotes_complement_repair_order_id_fkey(number)',
    )
    .eq('id', quoteId)
    .maybeSingle();
  if (error) throw error;
  if (!data?.parent_quote_id || !data.complement_repair_order_id) return null;
  const [parent, lines] = await Promise.all([
    supabase.from('quotes').select('number').eq('id', data.parent_quote_id).maybeSingle(),
    supabase
      .from('quote_lines')
      .select(
        'id, client_decision, source:ro_lines!quote_lines_source_ro_line_id_fkey(approval_photo_file_id)',
      )
      .eq('quote_id', quoteId),
  ]);
  if (parent.error) throw parent.error;
  if (lines.error) throw lines.error;
  const photoFileIds = lines.data
    .map((line) => line.source?.approval_photo_file_id)
    .filter((id): id is string => Boolean(id));
  return {
    parentQuoteId: data.parent_quote_id,
    parentNumber: parent.data?.number ?? null,
    repairOrderId: data.complement_repair_order_id,
    repairOrderNumber: data.order?.number ?? null,
    responseChannel: data.response_channel,
    respondedByName: data.responded_by_name,
    respondedAt: data.responded_at,
    photoFileIds: [...new Set(photoFileIds)],
    decisions: Object.fromEntries(
      lines.data.filter((line) => line.client_decision).map((line) => [line.id, line.client_decision!]),
    ),
  };
}

export function useQuoteComplement(quoteId: string) {
  return useQuery({
    queryKey: [...quotesKey, quoteId, 'complement'],
    queryFn: () => fetchQuoteComplement(quoteId),
  });
}

/** Suivi du devis complémentaire : qui a répondu, comment et quand. */
export function complementResponseEvent(complement: QuoteComplement | null | undefined) {
  if (!complement?.respondedAt) return null;
  return {
    tone: 's-blue',
    label: [
      'Réponse',
      complement.respondedByName && `de ${complement.respondedByName}`,
      channelText(complement.responseChannel),
    ]
      .filter(Boolean)
      .join(' '),
    date: complement.respondedAt,
  };
}

export interface ComplementaryQuoteSummary {
  id: string;
  number: string | null;
  status: QuoteStatus;
  abandoned_at: string | null;
  created_at: string;
}

/** Devis complémentaires d'un OR (fiche OR). */
export async function fetchComplementaryQuotes(repairOrderId: string): Promise<ComplementaryQuoteSummary[]> {
  const { data, error } = await supabase
    .from('quotes')
    .select('id, number, status, abandoned_at, created_at')
    .eq('complement_repair_order_id', repairOrderId)
    .order('created_at');
  if (error) throw error;
  return data;
}

export function useComplementaryQuotes(repairOrderId: string) {
  return useQuery({
    queryKey: [...quotesKey, 'complements', repairOrderId],
    queryFn: () => fetchComplementaryQuotes(repairOrderId),
  });
}

/** Prépare (ou reprend) le devis complémentaire de l'OR en pause ; renvoie son id. */
export async function createComplementaryQuote(repairOrderId: string): Promise<string> {
  const { data, error } = await supabase.rpc('create_complementary_quote', {
    p_repair_order_id: repairOrderId,
  });
  if (error) throw error;
  return data;
}

/** L'OR sort de pause sans le travail en plus (qui reste « à prévoir »). */
export async function resumeWithoutClientApproval(repairOrderId: string) {
  const { error } = await supabase.rpc('resume_without_client_approval', {
    p_repair_order_id: repairOrderId,
  });
  if (error) throw error;
}

export async function recordComplementaryResponse(
  quoteId: string,
  response: {
    channel: ResponseChannel;
    respondedBy: string;
    respondedAt: string;
    decisions: Record<string, 'accepted' | 'refused'>;
  },
) {
  const { error } = await supabase.rpc('record_complementary_response', {
    p_quote_id: quoteId,
    p_channel: response.channel,
    p_responded_by: response.respondedBy,
    p_responded_at: response.respondedAt,
    p_decisions: response.decisions,
  });
  if (error) throw error;
}

export interface RefusedWork {
  quote_id: string | null;
  quote_number: string | null;
  repair_order_id: string | null;
  repair_order_number: string | null;
  description: string | null;
  responded_at: string | null;
  responded_by_name: string | null;
  response_channel: string | null;
}

/** Travaux conseillés et refusés par le client sur un véhicule (historique du véhicule). */
export async function fetchVehicleRefusedWork(vehicleId: string): Promise<RefusedWork[]> {
  const { data, error } = await supabase
    .from('v_refused_work')
    .select(
      'quote_id, quote_number, repair_order_id, repair_order_number, description, responded_at, responded_by_name, response_channel',
    )
    .eq('vehicle_id', vehicleId)
    .order('responded_at', { ascending: false });
  if (error) throw error;
  return data;
}
