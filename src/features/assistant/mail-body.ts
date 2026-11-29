/**
 * Corps d'un mail reçu (texte brut gardé par la fonction mail-inbox) découpé pour la lecture :
 * paragraphes, listes à puces, signature et message cité repliés, liens repérés.
 */

export type MailBlock = { kind: 'paragraph'; lines: string[] } | { kind: 'list'; items: string[] };

export interface StructuredMail {
  blocks: MailBlock[];
  /** Signature (après « -- » ou après la formule de politesse), lignes non vides. */
  signature: string[];
  /** Ligne d'introduction du message cité (« Le … a écrit : »), s'il y en a une. */
  quoteHeader: string | null;
  /** Message cité (réponse précédente, transfert), lignes sans les « > ». */
  quote: string[];
  /** Adresses des liens du mail (hors message cité), sans doublon. */
  links: string[];
}

const BULLET = /^\s*(?:[-*•–·]|\d{1,2}[.)])\s+(.*)$/;
const QUOTE_HEADER = /^\s*(?:le|on)\s.{4,240}\s(?:a écrit|wrote)\s*:?\s*$/i;
const FORWARD_HEADER =
  /^\s*-{2,}\s*(?:message d['’]origine|message transféré|original message|forwarded message)\s*-{2,}\s*$/i;
const OUTLOOK_FROM = /^\s*(?:de|from)\s*:\s*\S/i;
const OUTLOOK_NEXT = /^\s*(?:envoyé|sent|date|à|to|objet|subject)\s*:/i;
const CLOSING =
  /^\s*(?:cordialement|bien cordialement|bien à vous|bonne (?:journée|soirée|fin de journée)|salutations|sincères salutations|meilleures salutations|merci(?: d['’]avance| par avance| beaucoup)?|best regards|kind regards|regards|à bientôt)[\s,.!]*$/i;
const LINK = /\b(?:https?:\/\/|www\.)[^\s<>()"']+[^\s<>()"'.,;:!?]/gi;
/** Lignes de signature au plus après la formule de politesse. */
const MAX_SIGNATURE_LINES = 8;

/** Index de la première ligne du message cité, ou -1. */
function quoteStart(lines: string[]): number {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? '';
    if (FORWARD_HEADER.test(line) || line.trimStart().startsWith('>')) return i;
    // « Le 18/11/2026 à 10:02, X <x@y> a écrit : » parfois coupé sur deux lignes
    if (QUOTE_HEADER.test(line) || (line.trim() && QUOTE_HEADER.test(`${line} ${lines[i + 1] ?? ''}`)))
      return i;
    if (OUTLOOK_FROM.test(line) && OUTLOOK_NEXT.test(lines[i + 1] ?? '')) return i;
  }
  return -1;
}

/** Index de la première ligne de signature (après « -- » ou la formule de politesse), ou -1. */
function signatureStart(lines: string[]): { start: number; keep: number } {
  const dashes = lines.findIndex((line) => /^--\s?$/.test(line));
  if (dashes >= 0) return { start: dashes + 1, keep: dashes };
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!CLOSING.test(lines[i] ?? '')) continue;
    const rest = lines.slice(i + 1).filter((line) => line.trim());
    if (rest.length === 0 || rest.length > MAX_SIGNATURE_LINES) return { start: -1, keep: lines.length };
    return { start: i + 1, keep: i + 1 };
  }
  return { start: -1, keep: lines.length };
}

/**
 * Lignes d'un paragraphe : une ligne longue sans ponctuation finale, suivie d'une ligne qui
 * commence en minuscule, est un retour à la ligne automatique du logiciel de mail (rejointe).
 */
function joinWrapped(lines: string[]): string[] {
  const out: string[] = [];
  for (const line of lines) {
    const previous = out[out.length - 1];
    if (
      previous !== undefined &&
      previous.length >= 60 &&
      !/[.:!?;]$/.test(previous) &&
      /^[a-zà-ÿ]/.test(line)
    ) {
      out[out.length - 1] = `${previous} ${line}`;
    } else {
      out.push(line);
    }
  }
  return out;
}

function toBlocks(lines: string[]): MailBlock[] {
  const blocks: MailBlock[] = [];
  let paragraph: string[] = [];
  const flush = () => {
    if (paragraph.length) blocks.push({ kind: 'paragraph', lines: joinWrapped(paragraph) });
    paragraph = [];
  };
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      flush();
      continue;
    }
    const bullet = line.match(BULLET);
    if (bullet) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.kind === 'list') last.items.push(bullet[1] ?? '');
      else blocks.push({ kind: 'list', items: [bullet[1] ?? ''] });
      continue;
    }
    paragraph.push(line);
  }
  flush();
  return blocks;
}

export function structureMailBody(text: string): StructuredMail {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const q = quoteStart(lines);
  const main = q >= 0 ? lines.slice(0, q) : lines;
  const quoted = q >= 0 ? lines.slice(q) : [];
  // « Le … a écrit : » (sur une ou deux lignes) : affiché en tête du bloc replié, retiré du message cité
  const firstQuoted = quoted[0] ?? '';
  const twoLines = `${firstQuoted.trim()} ${(quoted[1] ?? '').trim()}`;
  const headerLines = QUOTE_HEADER.test(firstQuoted) ? 1 : q >= 0 && QUOTE_HEADER.test(twoLines) ? 2 : 0;
  const header = headerLines === 1 ? firstQuoted.trim() : headerLines === 2 ? twoLines : null;
  const { start, keep } = signatureStart(main);
  const body = main.slice(0, keep);
  const signature =
    start >= 0
      ? main
          .slice(start)
          .map((line) => line.trim())
          .filter(Boolean)
      : [];
  const links = [...new Set([...body, ...signature].join('\n').match(LINK) ?? [])];
  return {
    blocks: toBlocks(body),
    signature,
    quoteHeader: header,
    quote: quoted.length
      ? quoted
          .slice(headerLines)
          .map((line) => line.replace(/^\s*>+ ?/, ''))
          .join('\n')
          .trim()
          .split('\n')
      : [],
    links,
  };
}

/** Lien cliquable : https ajouté aux adresses « www. ». */
export const linkHref = (url: string) => (/^https?:\/\//i.test(url) ? url : `https://${url}`);

/** Libellé court d'un lien : nom du site (sans « www. »). */
export function linkLabel(url: string) {
  try {
    return new URL(linkHref(url)).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/** Texte découpé en morceaux de texte et de liens, pour rendre les liens cliquables sans HTML. */
export function splitLinks(text: string): { text: string; href?: string }[] {
  const parts: { text: string; href?: string }[] = [];
  let index = 0;
  for (const match of text.matchAll(LINK)) {
    const at = match.index ?? 0;
    if (at > index) parts.push({ text: text.slice(index, at) });
    parts.push({ text: match[0], href: linkHref(match[0]) });
    index = at + match[0].length;
  }
  if (index < text.length) parts.push({ text: text.slice(index) });
  return parts;
}
