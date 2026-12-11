// Règles de l'envoi d'un e-mail par Resend : requête du bureau, expéditeur, HTML du message.
import { z } from 'zod';

/** Pièces jointes : 10 Mo au total (contrat avec photos compris). */
export const MAX_ATTACHMENTS_BYTES = 10 * 1024 * 1024;
/** Garde-fou contre un envoi en boucle : e-mails par période de 24 h. */
export const DAILY_LIMIT = 300;

/** Type de message : choisit l'adresse d'envoi (facturation@, atelier@, signature@…). */
export const MAIL_CATEGORIES = ['billing', 'workshop', 'signature'] as const;
export type MailCategory = (typeof MAIL_CATEGORIES)[number];

export const requestSchema = z.object({
  category: z.enum(MAIL_CATEGORIES).default('workshop'),
  to: z.email().max(254),
  // Autres contacts du client cochés à l'envoi (comptabilité…) : en copie
  cc: z.array(z.email().max(254)).max(10).optional(),
  subject: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(20_000),
  attachments: z
    .array(
      z.object({
        filename: z
          .string()
          .trim()
          .max(120)
          .regex(/^[^/\\<>:"|?*]+\.pdf$/i),
        content: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/),
      }),
    )
    .max(3)
    .default([]),
  // Même clé pour un nouvel essai : Resend n'envoie pas deux fois le même e-mail.
  idempotency_key: z.guid(),
  // Lien du document : bouton ajouté sous le message (le texte modifiable ne le contient pas)
  link: z.object({ label: z.string().trim().min(1).max(80), url: z.url({ protocol: /^https?$/ }).max(500) })
    .optional(),
  // Réponse à un mail reçu (Agent Direction) : envoyée dans le fil du client, mail marqué répondu
  inbox_email_id: z.guid().optional(),
});
export type MailRequest = z.infer<typeof requestSchema>;

/** Mail préparé par l'Agent Direction et validé : seul l'identifiant de l'action est envoyé. */
export const agentMailRequestSchema = z.object({ agent_action_id: z.guid(), idempotency_key: z.guid() });

/** Contenu noté par l'agent dans l'action (relu par la direction avant de valider). */
export const agentMailPayloadSchema = z.object({
  to: z.email().max(254),
  subject: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(20_000),
  category: z.enum(['billing', 'workshop']),
  invoice_ids: z.array(z.guid()).max(20).default([]),
});

const deadlinesSchema = z
  .array(z.object({ vehicle_id: z.guid(), kind: z.enum(['ct', 'tailgate', 'antipollution']) }))
  .max(40);

/** Échéances relancées par un mail de l'agent (notées à l'envoi : pas de relance pendant 3 mois). */
export function agentMailDeadlines(payload: unknown): z.infer<typeof deadlinesSchema> {
  const parsed = deadlinesSchema.safeParse((payload as { deadlines?: unknown } | null)?.deadlines ?? []);
  return parsed.success ? parsed.data : [];
}

/** Requête d'envoi tirée d'un mail préparé par l'agent (sans pièce jointe ni lien). */
export function agentMailRequest(payload: unknown, idempotencyKey: string): MailRequest | null {
  const parsed = agentMailPayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { to, subject, text, category } = parsed.data;
  return { category, to, subject, text, attachments: [], idempotency_key: idempotencyKey };
}

/** Mail groupé préparé par l'agent : même texte pour chaque client, {client} remplacé par son nom. */
export const agentMailingPayloadSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  text: z.string().trim().min(1).max(20_000),
  recipients: z
    .array(z.object({ client_id: z.guid(), name: z.string().trim().min(1).max(200), to: z.email().max(254) }))
    .min(1)
    .max(DAILY_LIMIT),
});

/** Un message par client du mail groupé (son adresse seule), null si l'action est illisible. */
export function mailingMessages(payload: unknown): { to: string; subject: string; text: string }[] | null {
  const parsed = agentMailingPayloadSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { subject, text, recipients } = parsed.data;
  const fill = (value: string, name: string) => value.replaceAll('{client}', name).trim();
  return recipients.map(({ to, name }) => ({
    to,
    subject: fill(subject, name).slice(0, 200),
    text: fill(text, name),
  }));
}

/** Envoi groupé de Resend (POST /emails/batch) : 100 messages par requête au plus. */
export const BATCH_SIZE = 100;

export function batches<T>(items: T[], size = BATCH_SIZE): T[][] {
  const result: T[][] = [];
  for (let at = 0; at < items.length; at += size) result.push(items.slice(at, at + size));
  return result;
}

/** Taille réelle (octets) d'un contenu en base64. */
export function base64Bytes(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - padding;
}

export const attachmentsBytes = (attachments: MailRequest['attachments']) =>
  attachments.reduce((total, file) => total + base64Bytes(file.content), 0);

export interface MailSettings {
  mail_domain: string | null;
  mail_billing_local: string;
  mail_workshop_local: string;
  mail_signature_local: string;
}

/**
 * Adresse d'envoi du message : début d'adresse du type de message + domaine des réglages
 * (les réponses reviennent sur cette adresse). Sans domaine réglé : adresse unique du secret
 * MAIL_FROM, réponses vers l'e-mail de l'entreprise. null : rien de configuré.
 */
export function senderFor(
  category: MailCategory,
  settings: MailSettings,
  fallback: { from: string | undefined; replyTo: string | null },
): { address: string; replyTo: string | null } | null {
  if (settings.mail_domain) {
    const local = {
      billing: settings.mail_billing_local,
      workshop: settings.mail_workshop_local,
      signature: settings.mail_signature_local,
    }[category];
    const address = `${local}@${settings.mail_domain}`;
    return { address, replyTo: address };
  }
  return fallback.from ? { address: fallback.from, replyTo: fallback.replyTo } : null;
}

/**
 * Réponse à un mail reçu : elle part de la boîte qui l'a reçu (comptoir@, atelier@…), réponses du
 * client comprises, quand cette boîte est du domaine d'envoi ; sinon de l'adresse habituelle.
 */
export function replySender(
  sender: { address: string; replyTo: string | null },
  mailbox: string | null | undefined,
): { address: string; replyTo: string | null } {
  const box = mailbox?.trim().toLowerCase() ?? '';
  const host = (address: string) => address.split('@')[1]?.toLowerCase() ?? '';
  if (!/^[^\s@<>"]+@[^\s@<>"]+$/.test(box) || host(box) !== host(sender.address)) return sender;
  return { address: box, replyTo: box };
}

/** Expéditeur affiché « Nom de l'atelier <adresse> » (sans caractère qui casserait l'en-tête). */
export function senderAddress(name: string, address: string): string {
  const clean = name.replace(/["<>\r\n]/g, '').trim();
  return clean ? `${clean} <${address}>` : address;
}

const escapeHtml = (text: string) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Version HTML du texte : liens cliquables, retours à la ligne gardés. */
export function textToHtml(text: string): string {
  const body = escapeHtml(text)
    .replace(/https?:\/\/[^\s<]+/g, (url) => `<a href="${url}">${url}</a>`)
    .replace(/\r?\n/g, '<br>\n');
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.5;color:#1f2933">${body}</div>`;
}

/** Sépare le message de la signature (« Cordialement, … ») : le bouton se place entre les deux. */
export function splitSignature(text: string): [string, string] {
  const at = text.lastIndexOf('\nCordialement');
  if (at < 0) return [text.trim(), ''];
  return [text.slice(0, at).trim(), text.slice(at).trim()];
}

/** Texte brut : message, lien du document, signature. */
export function mailText(text: string, link?: { label: string; url: string }): string {
  if (!link) return text;
  const [message, signature] = splitSignature(text);
  return [message, `${link.label} : ${link.url}`, signature].filter(Boolean).join('\n\n');
}

/** HTML : message, bouton du document (et lien de secours), signature. */
export function mailHtml(text: string, link?: { label: string; url: string }): string {
  if (!link) return textToHtml(text);
  const [message, signature] = splitSignature(text);
  const url = escapeHtml(link.url);
  const button =
    `<p style="margin:20px 0 8px"><a href="${url}" style="display:inline-block;background:#137017;color:#ffffff;` +
    `text-decoration:none;font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;padding:10px 16px;` +
    `border-radius:6px">${escapeHtml(link.label)}</a></p>` +
    `<p style="margin:0 0 16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;color:#626862">` +
    `Le bouton ne marche pas ? Copiez ce lien : <a href="${url}" style="color:#626862">${url}</a></p>`;
  return textToHtml(message) + button + (signature ? textToHtml(signature) : '');
}

/** Destinataires notés dans le journal des envois : le principal puis les copies. */
export const recipientsLabel = (request: Pick<MailRequest, 'to' | 'cc'>) =>
  [request.to, ...(request.cc ?? [])].join(', ');

/** Corps de la requête à l'API Resend (POST /emails). */
export function resendPayload(
  request: MailRequest,
  sender: { name: string; address: string; replyTo: string | null },
  inReplyTo?: string | null,
) {
  return {
    from: senderAddress(sender.name, sender.address),
    to: [request.to],
    ...(request.cc?.length ? { cc: request.cc } : {}),
    subject: request.subject,
    text: mailText(request.text, request.link),
    html: mailHtml(request.text, request.link),
    ...(sender.replyTo ? { reply_to: sender.replyTo } : {}),
    ...(request.attachments.length
      ? { attachments: request.attachments.map(({ filename, content }) => ({ filename, content })) }
      : {}),
    // Même fil que le mail reçu dans la messagerie du client
    ...(inReplyTo ? { headers: { 'In-Reply-To': inReplyTo, References: inReplyTo } } : {}),
  };
}

/** Identifiant de message utilisable dans un en-tête (« <…@…> », sans retour à la ligne). */
export function threadHeader(messageId: string | null | undefined): string | null {
  const value = (messageId ?? '').trim();
  return /^<[^<>\s]+@[^<>\s]+>$/.test(value) ? value : null;
}

/** Message affiché au bureau quand Resend refuse l'envoi. */
export function resendFailure(
  status: number,
  message: string | undefined,
): { status: number; error: string } {
  if (status === 422 || status === 400) {
    return {
      status: 400,
      error: `E-mail refusé par le service d’envoi : ${message ?? 'adresse ou contenu invalide'}`,
    };
  }
  if (status === 429) {
    return { status: 429, error: 'Trop d’e-mails envoyés en peu de temps : réessaie dans une minute' };
  }
  if (status === 401 || status === 403) {
    return { status: 503, error: 'Service d’envoi mal configuré (clé Resend ou domaine non vérifié)' };
  }
  return { status: 502, error: 'Service d’envoi indisponible : réessaie ou passe par ta messagerie' };
}
