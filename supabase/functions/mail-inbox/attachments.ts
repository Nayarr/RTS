// Pièces jointes d'un mail reçu : choisies, téléchargées chez Resend et lues par le tri (Haiku).
//
// Sont lus les PDF et les photos (facture, devis, contrôle technique, photo d'une panne…), et le
// texte des fichiers bureautiques (extrait ici : office.ts) : Word, Excel, PowerPoint, OpenDocument,
// RTF, pages web, CSV, texte, anciens .doc/.xls/.ppt ; dans une limite de taille qui borne le coût
// du tri. Les images insérées dans le texte (logo, signature) sont ignorées. Les fichiers ne sont
// pas gardés : seuls le résumé et le détail de chacun le sont.
import { encodeBase64 } from '@std/encoding';
import { z } from 'zod';
import {
  docxText,
  htmlText,
  legacyOfficeText,
  odfText,
  plainText,
  pptxText,
  rtfText,
  xlsxText,
} from './office.ts';

/** Pièces jointes lues par mail au plus (les suivantes sont seulement nommées au tri). */
export const MAX_READ_FILES = 5;
/** Taille au-delà de laquelle un fichier n'est pas lu (un PDF de quelques pages pèse bien moins). */
export const MAX_FILE_BYTES = 5 * 1024 * 1024;
/** Image insérée dans le texte : lue à partir de cette taille (photo d'iPhone), sinon logo ou signature. */
export const MIN_INLINE_PHOTO_BYTES = 100 * 1024;
/** Taille cumulée des fichiers lus pour un mail. */
export const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

const IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'] as const;
type ImageType = (typeof IMAGE_TYPES)[number];

/** Pièce jointe listée par Resend (GET /emails/receiving/{id}/attachments). */
export const attachmentListSchema = z.object({
  data: z
    .array(
      z.object({
        id: z.string(),
        filename: z.string().nullish(),
        size: z.number().nullish(),
        content_type: z.string().nullish(),
        content_disposition: z.string().nullish(),
        content_id: z.string().nullish(),
        download_url: z.string().url(),
      }),
    )
    .default([]),
});
export type ListedAttachment = z.infer<typeof attachmentListSchema>['data'][number];

/** Fichiers dont le texte est extrait par la fonction (l'API ne les lit pas). */
export type TextKind = 'docx' | 'xlsx' | 'pptx' | 'odf' | 'rtf' | 'html' | 'legacy' | 'text';

const TEXT_TYPES: Record<string, TextKind> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-word.document.macroenabled.12': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel.sheet.macroenabled.12': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
  'application/vnd.oasis.opendocument.text': 'odf',
  'application/vnd.oasis.opendocument.spreadsheet': 'odf',
  'application/vnd.oasis.opendocument.presentation': 'odf',
  'application/rtf': 'rtf',
  'text/rtf': 'rtf',
  'text/html': 'html',
  'application/msword': 'legacy',
  'application/vnd.ms-excel': 'legacy',
  'application/vnd.ms-powerpoint': 'legacy',
  'text/csv': 'text',
  'application/csv': 'text',
  'text/plain': 'text',
  'text/markdown': 'text',
  'text/xml': 'text',
  'application/xml': 'text',
  'application/json': 'text',
};
const TEXT_EXTENSIONS: [RegExp, TextKind][] = [
  [/\.(docx|docm|dotx)$/, 'docx'],
  [/\.(xlsx|xlsm)$/, 'xlsx'],
  [/\.(pptx|ppsx)$/, 'pptx'],
  [/\.(odt|ods|odp)$/, 'odf'],
  [/\.rtf$/, 'rtf'],
  [/\.html?$/, 'html'],
  [/\.(doc|xls|ppt|pps)$/, 'legacy'],
  [/\.(csv|tsv|txt|md|json|xml|log)$/, 'text'],
];

/**
 * Type lisible par le tri, d'après le type annoncé puis l'extension du fichier : PDF ou image (lus
 * par l'API), Word, Excel ou CSV (texte extrait par la fonction).
 */
export function readableKind(file: Pick<ListedAttachment, 'filename' | 'content_type'>):
  | { kind: 'pdf' }
  | { kind: 'image'; mediaType: ImageType }
  | { kind: TextKind }
  | null {
  const type = (file.content_type ?? '').toLowerCase().split(';')[0].trim();
  const name = (file.filename ?? '').toLowerCase();
  if (type === 'application/pdf' || (!type.startsWith('image/') && name.endsWith('.pdf'))) {
    return { kind: 'pdf' };
  }
  const byExtension = TEXT_EXTENSIONS.find(([pattern]) => pattern.test(name))?.[1];
  // CSV annoncé comme ancien Excel (Windows le fait souvent) : lu en texte d'après son extension
  if (TEXT_TYPES[type] === 'legacy' && byExtension && byExtension !== 'legacy') return { kind: byExtension };
  const textKind = TEXT_TYPES[type];
  if (textKind) {
    // Texte annoncé : fichier de texte ou de données seulement (pas de page HTML enregistrée en texte)
    if (textKind !== 'text' || /\.(csv|tsv|txt|md|json|xml|log)$/.test(name) || type !== 'text/plain') {
      return { kind: textKind };
    }
  }
  if (!type.startsWith('image/')) {
    const found = TEXT_EXTENSIONS.find(([pattern]) => pattern.test(name));
    if (found) return { kind: found[1] };
  }
  if ((IMAGE_TYPES as readonly string[]).includes(type)) {
    return { kind: 'image', mediaType: type as ImageType };
  }
  if (type === 'image/jpg') return { kind: 'image', mediaType: 'image/jpeg' };
  const byName: [RegExp, ImageType][] = [
    [/\.jpe?g$/, 'image/jpeg'],
    [/\.png$/, 'image/png'],
    [/\.gif$/, 'image/gif'],
    [/\.webp$/, 'image/webp'],
  ];
  if (!type || type === 'application/octet-stream') {
    const found = byName.find(([pattern]) => pattern.test(name));
    if (found) return { kind: 'image', mediaType: found[1] };
  }
  return null;
}

/** Petite image insérée dans le texte : logo ou signature, sans intérêt pour le tri. */
function isInlineLogo(file: ListedAttachment): boolean {
  return (file.content_disposition ?? '').toLowerCase() === 'inline' && Boolean(file.content_id) &&
    readableKind(file)?.kind === 'image' && (file.size ?? 0) < MIN_INLINE_PHOTO_BYTES;
}

/**
 * Pièces jointes à lire : PDF et photos, hors petites images insérées dans le texte (logo,
 * signature ; l'iPhone envoie aussi ses photos et ses PDF « inline » : ceux-là sont lus), de taille
 * raisonnable, cinq au plus et 10 Mo en tout.
 */
export function pickReadable(files: readonly ListedAttachment[]): ListedAttachment[] {
  const picked: ListedAttachment[] = [];
  let total = 0;
  for (const file of files) {
    if (picked.length >= MAX_READ_FILES) break;
    if (!readableKind(file)) continue;
    if (isInlineLogo(file)) continue;
    const size = file.size ?? 0;
    if (size <= 0 || size > MAX_FILE_BYTES || total + size > MAX_TOTAL_BYTES) continue;
    picked.push(file);
    total += size;
  }
  return picked;
}

/** Fichier téléchargé, prêt à être joint à la demande de tri. */
export interface ReadFile {
  filename: string;
  bytes: Uint8Array;
  kind: NonNullable<ReturnType<typeof readableKind>>;
  /** Word, Excel, CSV : texte extrait du fichier. */
  text?: string;
}

/** Texte d'un fichier bureautique ; null si le fichier est illisible ou vide. */
export function extractText(kind: TextKind, bytes: Uint8Array): string | null {
  switch (kind) {
    case 'docx':
      return docxText(bytes);
    case 'xlsx':
      return xlsxText(bytes);
    case 'pptx':
      return pptxText(bytes);
    case 'odf':
      return odfText(bytes);
    case 'rtf':
      return rtfText(bytes);
    case 'html':
      return htmlText(bytes);
    case 'legacy':
      return legacyOfficeText(bytes);
    default:
      return plainText(bytes);
  }
}

/**
 * Bloc de contenu de l'API Anthropic pour un fichier : document PDF ou image en base64, ou document
 * texte pour un Word, un Excel ou un CSV.
 */
export function contentBlock(file: ReadFile) {
  const title = file.filename.slice(0, 200);
  if (file.kind.kind !== 'pdf' && file.kind.kind !== 'image') {
    return {
      type: 'document' as const,
      source: { type: 'text' as const, media_type: 'text/plain' as const, data: file.text ?? '' },
      title,
    };
  }
  const data = encodeBase64(file.bytes);
  return file.kind.kind === 'pdf'
    ? {
      type: 'document' as const,
      source: { type: 'base64' as const, media_type: 'application/pdf' as const, data },
      title,
    }
    : {
      type: 'image' as const,
      source: { type: 'base64' as const, media_type: file.kind.mediaType, data },
    };
}

/** Résumés des seules pièces vraiment lues : le tri en invente parfois d'après le nom du fichier. */
export function readSummaries<T extends { fichier: string }>(
  summaries: readonly T[],
  read: readonly { filename: string }[],
): T[] {
  const names = new Set(read.map((file) => file.filename.trim().toLowerCase()));
  return summaries.filter((item) => names.has(item.fichier.trim().toLowerCase()));
}

/**
 * Résumés et détails rendus par le tri, rangés sur les pièces jointes gardées avec le mail (par nom
 * de fichier ; un fichier non lu garde seulement son nom et son type).
 */
export function withSummaries<T extends { filename?: string | null }>(
  attachments: readonly T[],
  summaries: readonly { fichier: string; resume: string; detail?: readonly string[] }[],
): (T & { summary?: string; detail?: string[] })[] {
  const byName = new Map(summaries.map((item) => [item.fichier.trim().toLowerCase(), item]));
  return attachments.map((file) => {
    const found = byName.get((file.filename ?? '').trim().toLowerCase());
    if (!found) return { ...file };
    const detail = (found.detail ?? []).map((line) => line.trim()).filter(Boolean);
    return { ...file, summary: found.resume.trim(), ...(detail.length ? { detail } : {}) };
  });
}

/**
 * Lien de téléchargement accepté : en https chez Resend (lien signé de son CDN, cdn.resend.app), ou
 * chez l'API réglée par RESEND_API_URL (serveur de test). Rien d'autre n'est appelé avec un lien reçu.
 */
export function trustedDownload(url: string, apiUrl: string): boolean {
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return false;
  }
  const api = new URL(apiUrl);
  if (target.host === api.host && target.protocol === api.protocol) return true;
  return target.protocol === 'https:' &&
    (target.hostname === 'cdn.resend.app' || target.hostname === 'resend.com' ||
      target.hostname.endsWith('.resend.com'));
}
