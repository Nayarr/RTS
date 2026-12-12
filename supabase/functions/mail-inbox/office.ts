// Texte des pièces jointes bureautiques : l'API ne lit que les PDF et les images, la fonction extrait
// donc elle-même le texte de ces fichiers avant de le joindre au tri.
//   * Word (.docx), Excel (.xlsx), PowerPoint (.pptx) ;
//   * OpenDocument (LibreOffice : .odt, .ods, .odp) ;
//   * RTF, pages web (.html), CSV, texte et données (.txt, .md, .json, .xml…) ;
//   * anciens formats binaires (.doc, .xls, .ppt) : texte lisible repris au mieux dans le fichier.
import { unzipSync } from 'fflate';

/** Texte lu par fichier au plus (environ 10 000 jetons) : la suite n'est pas envoyée au tri. */
export const MAX_TEXT_CHARS = 30_000;
/** Taille décompressée au-delà de laquelle une partie du fichier n'est pas ouverte (archive piégée). */
export const MAX_UNZIPPED_BYTES = 20 * 1024 * 1024;
/** Lignes lues par feuille Excel au plus. */
export const MAX_SHEET_ROWS = 500;

const TRUNCATED = '\n[… suite du fichier non lue]';

const ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  // Pages web (.html) : lettres accentuées et signes courants en français
  nbsp: ' ',
  eacute: 'é',
  egrave: 'è',
  ecirc: 'ê',
  euml: 'ë',
  agrave: 'à',
  acirc: 'â',
  ccedil: 'ç',
  icirc: 'î',
  iuml: 'ï',
  ocirc: 'ô',
  ugrave: 'ù',
  ucirc: 'û',
  oelig: 'œ',
  euro: '€',
  deg: '°',
  laquo: '«',
  raquo: '»',
  rsquo: '’',
  lsquo: '‘',
  hellip: '…',
  ndash: '-',
  mdash: '-',
};
/** Majuscules accentuées (&Eacute;…) : même lettre, en capitale. */
const entity = (code: string) => {
  const lower = ENTITIES[code.toLowerCase()];
  return lower !== undefined && code[0] !== code[0].toLowerCase() && code.length > 2 &&
      !/^(amp|lt|gt|quot|apos|nbsp)$/i.test(code)
    ? lower.toUpperCase()
    : lower;
};

/** Caractères XML échappés rendus tels quels (&amp;, &#233;, &#xE9;…). */
export function decodeXml(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, code: string) => {
    if (code[0] === '#') {
      const value = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(value) && value > 0 && value <= 0x10ffff ? String.fromCodePoint(value) : '';
    }
    return entity(code) ?? match;
  });
}

/** Texte coupé à la limite, avec une marque de coupure. */
export function clip(text: string, max = MAX_TEXT_CHARS): string {
  const clean = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  return clean.length > max ? clean.slice(0, max) + TRUNCATED : clean;
}

/** Parties choisies d'un fichier Office (archive zip), décodées en texte ; null si illisible. */
function unzipText(bytes: Uint8Array, keep: (name: string) => boolean): Map<string, string> | null {
  try {
    const files = unzipSync(bytes, {
      filter: (file) => keep(file.name) && file.originalSize <= MAX_UNZIPPED_BYTES,
    });
    const decoder = new TextDecoder();
    return new Map(Object.entries(files).map(([name, data]) => [name, decoder.decode(data)]));
  } catch {
    return null;
  }
}

/** Texte d'un document Word : paragraphes dans l'ordre, tableaux compris. */
export function docxText(bytes: Uint8Array): string | null {
  const xml = unzipText(bytes, (name) => name === 'word/document.xml')?.get('word/document.xml');
  if (!xml) return null;
  // Tableaux : une ligne par rangée, cellules séparées par « | » (comme un tableur)
  const flat = xml.replace(
    /<w:tbl>[\s\S]*?<\/w:tbl>/g,
    (table) =>
      (table.match(/<w:tr[\s>][\s\S]*?<\/w:tr>/g) ?? [])
        .map((row) => {
          // Morceaux d'un paragraphe collés (Word coupe parfois un mot), paragraphes d'une cellule espacés
          const cells = (row.match(/<w:tc[\s>][\s\S]*?<\/w:tc>/g) ?? []).map((cell) =>
            (cell.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [])
              .map((paragraph) =>
                [...paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) => match[1]).join(
                  '',
                )
              )
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim()
          );
          return `<w:p><w:r><w:t>${cells.join(' | ')}</w:t></w:r></w:p>`;
        })
        .join(''),
  );
  const paragraphs = flat.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
  const lines = paragraphs.map((paragraph) => {
    // Tabulations et sauts de ligne gardés à leur place dans le texte
    const marked = paragraph.replace(/<w:tab\/>/g, '<w:t>\t</w:t>').replace(/<w:br\/>/g, '<w:t>\n</w:t>');
    return decodeXml(
      [...marked.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/g)].map((match) => match[1]).join(''),
    );
  });
  const text = clip(lines.join('\n'));
  return text || null;
}

/** « B12 » → 1 (colonne B, à partir de 0). */
export function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/i.exec(ref)?.[0].toUpperCase() ?? 'A';
  return [...letters].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1;
}

/** Texte d'une cellule `<t>` (texte simple ou enrichi). */
const runsText = (xml: string) =>
  decodeXml([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((match) => match[1]).join(''));

/**
 * Texte d'un classeur Excel : chaque feuille avec son nom, une ligne par rangée, cellules séparées
 * par « | » (colonnes vides gardées). Les dates restent en nombre de jours (format Excel).
 */
export function xlsxText(bytes: Uint8Array): string | null {
  const parts = unzipText(
    bytes,
    (name) =>
      name === 'xl/workbook.xml' || name === 'xl/sharedStrings.xml' ||
      /^xl\/worksheets\/sheet\d+\.xml$/.test(name),
  );
  if (!parts) return null;
  const shared = [...(parts.get('xl/sharedStrings.xml') ?? '').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((
    match,
  ) => runsText(match[1]));
  const names = [...(parts.get('xl/workbook.xml') ?? '').matchAll(/<sheet\b[^>]*\bname="([^"]*)"/g)].map((
    match,
  ) => decodeXml(match[1]));
  const sheets = [...parts.keys()]
    .filter((name) => name.startsWith('xl/worksheets/'))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]));

  const blocks: string[] = [];
  sheets.forEach((sheet, sheetIndex) => {
    const xml = parts.get(sheet) ?? '';
    const rows: string[] = [];
    for (const row of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (rows.length >= MAX_SHEET_ROWS) {
        rows.push('[… lignes suivantes non lues]');
        break;
      }
      const cells: string[] = [];
      for (const cell of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attributes = cell[1];
        const content = cell[2] ?? '';
        const ref = /\br="([A-Z]+\d+)"/i.exec(attributes)?.[1];
        const type = /\bt="(\w+)"/.exec(attributes)?.[1];
        const raw = /<v>([\s\S]*?)<\/v>/.exec(content)?.[1];
        let value = '';
        if (type === 's' && raw !== undefined) value = shared[Number(raw)] ?? '';
        else if (type === 'inlineStr') value = runsText(content);
        else if (type === 'b' && raw !== undefined) value = raw === '1' ? 'VRAI' : 'FAUX';
        else if (raw !== undefined) value = decodeXml(raw);
        const index = ref ? columnIndex(ref) : cells.length;
        while (cells.length < index) cells.push('');
        cells[index] = value.replace(/\s+/g, ' ').trim();
      }
      while (cells.length && !cells[cells.length - 1]) cells.pop();
      if (cells.length) rows.push(cells.join(' | '));
    }
    if (rows.length) {
      blocks.push(`Feuille « ${names[sheetIndex] ?? `Feuille ${sheetIndex + 1}`} »\n${rows.join('\n')}`);
    }
  });
  const text = clip(blocks.join('\n\n'));
  return text || null;
}

/** Texte d'un fichier CSV ou texte : UTF-8, sinon Windows-1252 (export d'un vieux logiciel). */
export function plainText(bytes: Uint8Array): string | null {
  let text = new TextDecoder('utf-8').decode(bytes);
  if (text.includes('�')) text = new TextDecoder('windows-1252').decode(bytes);
  const clean = clip(text.replace(/^﻿/, '').replace(/\r\n?/g, '\n'));
  return clean || null;
}

/** Texte des diapositives d'un PowerPoint, dans l'ordre, chacune avec son numéro. */
export function pptxText(bytes: Uint8Array): string | null {
  const parts = unzipText(bytes, (name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
  if (!parts) return null;
  const slides = [...parts.keys()].sort(
    (a, b) => Number(/(\d+)\.xml$/.exec(a)?.[1]) - Number(/(\d+)\.xml$/.exec(b)?.[1]),
  );
  const blocks = slides.flatMap((name, index) => {
    const xml = parts.get(name) ?? '';
    const lines = (xml.match(/<a:p>[\s\S]*?<\/a:p>/g) ?? [])
      .map((paragraph) =>
        decodeXml([...paragraph.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((match) => match[1]).join(''))
          .trim()
      )
      .filter(Boolean);
    return lines.length ? [`Diapositive ${index + 1}\n${lines.join('\n')}`] : [];
  });
  const text = clip(blocks.join('\n\n'));
  return text || null;
}

/** Texte d'un paragraphe OpenDocument (espaces, tabulations et sauts de ligne compris). */
const odfParagraph = (xml: string) =>
  decodeXml(
    xml
      .replace(/<text:s(?:\s+text:c="(\d+)")?\s*\/>/g, (_, count?: string) => ' '.repeat(Number(count ?? 1)))
      .replace(/<text:tab\s*\/>/g, '\t')
      .replace(/<text:line-break\s*\/>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  );

/**
 * Texte d'un document OpenDocument (LibreOffice) : texte (.odt), classeur (.ods, une ligne par
 * rangée, cellules séparées par « | ») ou présentation (.odp).
 */
export function odfText(bytes: Uint8Array): string | null {
  const xml = unzipText(bytes, (name) => name === 'content.xml')?.get('content.xml');
  if (!xml) return null;
  const body = xml.replace(/<table:table-row\b[^>]*>([\s\S]*?)<\/table:table-row>/g, (_, row: string) => {
    const cells: string[] = [];
    for (
      const cell of row.matchAll(
        /<table:(?:covered-)?table-cell\b([^>]*?)(?:\/>|>([\s\S]*?)<\/table:(?:covered-)?table-cell>)/g,
      )
    ) {
      const repeat = Math.min(Number(/table:number-columns-repeated="(\d+)"/.exec(cell[1])?.[1] ?? 1), 50);
      const value = (cell[2]?.match(/<text:p\b[\s\S]*?<\/text:p>/g) ?? []).map(odfParagraph).join(' ').trim();
      for (let index = 0; index < repeat; index++) cells.push(value);
    }
    while (cells.length && !cells[cells.length - 1]) cells.pop();
    return cells.length ? `<text:p>${cells.join(' | ').replace(/</g, '&lt;')}</text:p>` : '';
  });
  const lines = (body.match(/<text:(?:p|h)\b[\s\S]*?<\/text:(?:p|h)>/g) ?? []).map(odfParagraph);
  const text = clip(lines.join('\n'));
  return text || null;
}

/** Texte d'un fichier RTF : mise en forme retirée, accents (\\'e9) et caractères Unicode rendus. */
export function rtfText(bytes: Uint8Array): string | null {
  const source = new TextDecoder('windows-1252').decode(bytes);
  if (!source.startsWith('{\\rtf')) return null;
  const text = source
    // Retours à la ligne du fichier : sans effet en RTF (seuls \par et \line en font), mais ils
    // terminent le mot de commande qui les précède
    .replace(/(\\[a-z]+-?\d*)\r?\n/gi, '$1 ')
    .replace(/\r?\n/g, '')
    // Groupes qui ne sont pas du texte (polices, couleurs, styles, images, informations)
    .replace(
      /\{(?:\\\*)?\\(?:fonttbl|colortbl|stylesheet|info|pict|listtable|listoverridetable|themedata|datastore|latentstyles|generator)\b(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\}/g,
      '',
    )
    .replace(
      /\\'([0-9a-f]{2})/gi,
      (_, hex: string) => new TextDecoder('windows-1252').decode(new Uint8Array([parseInt(hex, 16)])),
    )
    .replace(/\\u(-?\d+)\??/g, (_, code: string) => String.fromCharCode((Number(code) + 65536) % 65536))
    .replace(/\\(?:par|line|row)\b ?/g, '\n')
    .replace(/\\(?:tab|cell)\b ?/g, '\t')
    .replace(/\\[a-z]+-?\d* ?/gi, '')
    .replace(/\\([{}\\])/g, '$1')
    .replace(/[{}]/g, '');
  const clean = clip(text.replace(/\t+/g, ' | '));
  return clean || null;
}

/** Texte d'une page web enregistrée (.html) : balises retirées, blocs à la ligne. */
export function htmlText(bytes: Uint8Array): string | null {
  const html = plainText(bytes);
  if (!html) return null;
  const text = decodeXml(
    html
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/gi, '')
      .replace(/<(?:br|\/p|\/div|\/tr|\/li|\/h\d)\b[^>]*>/gi, '\n')
      .replace(/<\/t[dh]>/gi, ' | ')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' '),
  );
  const clean = clip(text.replace(/[ \t]+/g, ' '));
  return clean || null;
}

/** Suites de caractères lisibles (alphabet latin) d'un fichier binaire, assez longues pour être du texte. */
function readableRuns(text: string): string[] {
  return text.match(/[\p{Script=Latin}\p{Nd}][\p{Script=Latin}\p{Nd}\p{P}\p{Zs}€°²]{3,}/gu) ?? [];
}

/** Texte Unicode (UTF-16) d'un fichier binaire, lu à partir de l'octet donné (0 ou 1). */
const utf16Runs = (bytes: Uint8Array, start: number) => {
  const end = start + Math.floor((bytes.byteLength - start) / 2) * 2;
  return readableRuns(new TextDecoder('utf-16le').decode(bytes.subarray(start, end)));
};

/**
 * Texte d'un ancien fichier Office (.doc, .xls, .ppt, format binaire) : sans lecteur complet du
 * format, le texte lisible est repris tel qu'il est rangé dans le fichier (Unicode puis Windows-1252),
 * sans la mise en page. Suffisant pour un bon de commande ou une liste ; null si presque rien.
 */
export function legacyOfficeText(bytes: Uint8Array): string | null {
  // Texte rangé en Unicode (aligné sur un octet pair ou impair) ou en Windows-1252 : la lecture qui
  // donne le plus de texte l'emporte
  const readings = [
    utf16Runs(bytes, 0),
    utf16Runs(bytes, 1),
    readableRuns(new TextDecoder('windows-1252').decode(bytes)),
  ];
  const length = (runs: string[]) =>
    runs.reduce((total, run) => total + (run.length >= 4 ? run.length : 0), 0);
  const runs = readings
    .reduce((best, reading) => (length(reading) > length(best) ? reading : best))
    .map((run) => run.replace(/\s+/g, ' ').trim())
    // Noms de polices, de styles et de parties du fichier : pas du texte du document
    .filter((run) =>
      run.length >= 4 &&
      !/^(Times New Roman|Arial|Calibri|Normal|Default|Microsoft|Root Entry|WordDocument|Workbook|SummaryInformation|DocumentSummaryInformation|PowerPoint Document|Current User)/i
        .test(run)
    );
  const seen = new Set<string>();
  const unique = runs.filter((run) => !seen.has(run) && seen.add(run));
  const text = clip(unique.join('\n'));
  return text.length >= 20 ? text : null;
}
