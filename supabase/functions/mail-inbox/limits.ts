// Bornes de la réception des mails : tailles lues, quotas, suivi des appels refusés.

/** Événement de Resend (destinataires, objet, noms des pièces jointes : quelques Ko). */
export const MAX_WEBHOOK_BYTES = 1024 * 1024;
/** Contenu d'un mail lu à l'API Resend (texte et HTML, images insérées comprises). */
export const MAX_EMAIL_BYTES = 10 * 1024 * 1024;
/** Liste des pièces jointes d'un mail. */
export const MAX_LIST_BYTES = 1024 * 1024;

/**
 * Corps d'une requête ou d'une réponse, lu au fur et à mesure et abandonné dès que la taille permise
 * est dépassée (null) : la taille annoncée n'est jamais crue sur parole.
 */
export async function readBounded(
  source: { body: ReadableStream<Uint8Array> | null },
  max: number,
): Promise<Uint8Array | null> {
  if (!source.body) return new Uint8Array();
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

/** Contenu JSON d'une réponse ; null si trop grand ou illisible. */
export async function readJson(source: Response, max: number): Promise<unknown> {
  const bytes = await readBounded(source, max);
  if (!bytes) return null;
  try {
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

/** Garde-fou contre un envoi en masse vers la boîte : mails triés par période de 24 h. */
export const DAILY_LIMIT = 400;
/** Mails triés par période de 24 h pour un même expéditeur : un seul ne vide pas le quota de tous. */
export const SENDER_DAILY_LIMIT = 40;
/** Réponses préparées par période de 24 h pour un même expéditeur. */
export const SENDER_REPLY_LIMIT = 10;

/** Mail gardé sans tri automatique : afflux anormal, tous expéditeurs ou un seul. */
export const overTriageLimit = (counts: { total: number; sender: number }) =>
  counts.total >= DAILY_LIMIT || counts.sender >= SENDER_DAILY_LIMIT;

/** Durée pendant laquelle un appel authentique de Resend n'est pas remplacé par un appel refusé. */
const TRUSTED_FOR_MS = 12 * 3_600_000;
/** Un même refus n'est pas réécrit plus souvent. */
const REFUSED_EVERY_MS = 10 * 60_000;

/**
 * Appel à la signature refusée : noté seulement s'il aide au diagnostic (secret mal réglé). N'importe
 * qui peut appeler cette adresse : il n'efface pas le suivi d'un appel authentique récent et ne fait
 * pas écrire la base à chaque fois.
 */
export function notesRefusal(
  last: { result: string; received_at: string } | null,
  hasSignature: boolean,
  now = Date.now(),
): boolean {
  if (!hasSignature) return false;
  if (!last) return true;
  const age = now - Date.parse(last.received_at);
  return age > (last.result === 'bad_signature' ? REFUSED_EVERY_MS : TRUSTED_FOR_MS);
}
