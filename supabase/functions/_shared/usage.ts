// Limites des appels payants : la place est réservée AVANT l'appel, sous verrou de la base
// (reserve_usage, reserve_emails) ; des demandes simultanées ne dépassent donc pas la limite.

/** Client de service (seul autorisé à réserver). */
interface Rpc {
  rpc(
    name: string,
    args: Record<string, unknown>,
  ): PromiseLike<{ data: unknown; error: { message: string } | null }>;
}
export type UsageKind = 'agent' | 'briefing' | 'diagnostic' | 'label_read';

async function reserve(call: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await call;
  // Compteur illisible : l'appel payant n'est pas fait
  if (error) throw new Error(`réservation : ${error.message}`);
  return typeof data === 'string' ? data : null;
}

/** Réserve une demande de cette personne ; null si sa limite sur 24 h est atteinte. */
export const reserveUsage = (admin: Rpc, kind: UsageKind, profileId: string, limit: number) =>
  reserve(admin.rpc('reserve_usage', { p_kind: kind, p_profile_id: profileId, p_limit: limit }));

/** Réserve des e-mails du plafond de l'atelier ; null s'il serait dépassé. */
export const reserveEmails = (admin: Rpc, count: number, limit: number) =>
  reserve(admin.rpc('reserve_emails', { p_count: count, p_limit: limit }));

/** Rend une réservation (service en panne, ou e-mail déjà noté dans email_deliveries). */
export async function releaseUsage(admin: Rpc, id: string): Promise<void> {
  const { error } = await admin.rpc('release_usage', { p_id: id });
  if (error) console.error('réservation non rendue', error.message);
}
