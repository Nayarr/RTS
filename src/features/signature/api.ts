import { invokeFunction } from '@/lib/functions';
import type { PackagesSummaryData } from '@/features/repair-orders/packages-summary';
import type { RoadsideSummaryData } from '@/features/repair-orders/roadside';
import { supabase } from '@/lib/supabase';

export type SignatureChannel = 'kiosk' | 'email';
export type SignatureRequestStatus = 'pending' | 'signed' | 'cancelled' | 'expired';

/** Demande de signature d'un OR (« expired » : pas signée à temps). */
export interface SignatureRequest {
  id: string;
  channel: SignatureChannel;
  status: SignatureRequestStatus;
  /** Lien envoyé au client absent (e-mail). */
  token: string | null;
  expires_at: string;
  /** Temps restant calculé par le serveur (pas d'écart d'horloge avec la borne). */
  seconds_left: number;
  signer_name: string | null;
  signed_at: string | null;
  created_at: string;
}

/** Demande affichée sur la borne : l'OR ou le devis à signer. */
export interface KioskSignatureRequest extends SignatureRequest {
  /** OR (autorisation des travaux) ou devis (acceptation). */
  kind?: 'repair_order' | 'quote';
  /** Devis : total TTC affiché au client. */
  total_ttc?: number | null;
  number: string;
  vehicle_plate: string | null;
  client_name: string | null;
  requested_work: string;
  /** Dépannage extérieur : lieu et prix du déplacement. */
  roadside?: RoadsideSummaryData | null;
  /** OR avec forfaits : intitulés et prix, total si tout est au forfait. */
  packages?: PackagesSummaryData | null;
  /** Empreinte du document affiché, renvoyée avec la signature. */
  fingerprint?: string;
}

export const signatureRequestKey = (repairOrderId: string) => ['signature-request', repairOrderId] as const;
export const kioskSignatureKey = ['kiosk', 'pending-signatures'] as const;

export async function requestSignature(repairOrderId: string, channel: SignatureChannel) {
  const { data, error } = await supabase.rpc('request_repair_order_signature', {
    p_repair_order_id: repairOrderId,
    p_channel: channel,
  });
  if (error) throw error;
  return data as unknown as SignatureRequest;
}

export async function cancelSignatureRequest(requestId: string) {
  const { error } = await supabase.rpc('cancel_signature_request', { p_request_id: requestId });
  if (error) throw error;
}

/** Dernière demande de l'OR, ou null. */
export async function fetchSignatureRequest(repairOrderId: string) {
  const { data, error } = await supabase.rpc('repair_order_signature_request', {
    p_repair_order_id: repairOrderId,
  });
  if (error) throw error;
  return (data as unknown as SignatureRequest | null) ?? null;
}

/** Borne de signature : toutes les demandes en cours (1 minute chacune), de la plus ancienne à la plus récente. */
export async function fetchKioskPendingSignatures(): Promise<KioskSignatureRequest[]> {
  const { data, error } = await supabase.rpc('kiosk_pending_signatures');
  if (error) throw error;
  return (data as unknown as KioskSignatureRequest[] | null) ?? [];
}

export async function kioskSign(
  requestId: string,
  signerName: string,
  signatureFileId: string,
  fingerprint?: string,
) {
  const { error } = await supabase.rpc('kiosk_sign_repair_order', {
    p_request_id: requestId,
    p_signer_name: signerName,
    p_signature_file_id: signatureFileId,
    p_fingerprint: fingerprint,
  });
  if (error) throw error;
}

/** Lien e-mail : le client absent signe en ligne un OR ou un contrat de location (page publique, sans compte). */
export async function signOnline(body: {
  token: string;
  signer_name: string;
  signature: string;
  fingerprint?: string;
}) {
  return invokeFunction<{ status: 'signed' }>('ro-signature', body);
}

/** Bureau : dernier signal de la borne (secondes écoulées, null si jamais vue). */
export async function fetchKioskStatus() {
  const { data, error } = await supabase.rpc('kiosk_status');
  if (error) throw error;
  return data as unknown as { last_seen_at: string | null; seconds_ago: number | null };
}

export const kioskStatusKey = ['kiosk', 'status'] as const;
