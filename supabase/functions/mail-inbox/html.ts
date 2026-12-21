// Lecture de HTML et de XML venus de l'extérieur, en une seule passe : le temps de lecture reste
// proportionnel à la taille du fichier, même mal formé (balises jamais fermées, répétées…).

/** Élément lu : attributs, contenu, et ce qui suit immédiatement sa balise fermante. */
export interface XmlElement {
  attributes: string;
  inner: string;
  start: number;
  end: number;
}

const isNameEnd = (char: string | undefined) =>
  char === '>' || char === '/' || char === ' ' || char === '\n' || char === '\t' || char === '\r';

/**
 * Éléments `<name>…</name>` dans l'ordre (non imbriqués : le premier `</name>` ferme). S'arrête à la
 * première balise jamais fermée : rien de lisible après elle.
 */
export function* xmlElements(xml: string, name: string): Generator<XmlElement> {
  const open = `<${name}`;
  const close = `</${name}>`;
  let from = 0;
  while (true) {
    const start = xml.indexOf(open, from);
    if (start < 0) return;
    const after = start + open.length;
    if (!isNameEnd(xml[after])) {
      from = after;
      continue;
    }
    const tagEnd = xml.indexOf('>', after);
    if (tagEnd < 0) return;
    if (xml[tagEnd - 1] === '/') {
      yield { attributes: xml.slice(after, tagEnd - 1), inner: '', start, end: tagEnd + 1 };
      from = tagEnd + 1;
      continue;
    }
    const closing = xml.indexOf(close, tagEnd + 1);
    if (closing < 0) return;
    const end = closing + close.length;
    yield { attributes: xml.slice(after, tagEnd), inner: xml.slice(tagEnd + 1, closing), start, end };
    from = end;
  }
}

/** Éléments remplacés par le texte donné, le reste gardé. */
export function replaceElements(xml: string, name: string, replace: (element: XmlElement) => string): string {
  const parts: string[] = [];
  let from = 0;
  for (const element of xmlElements(xml, name)) {
    parts.push(xml.slice(from, element.start), replace(element));
    from = element.end;
  }
  parts.push(xml.slice(from));
  return parts.join('');
}

/**
 * Texte sans balises. `onTag` rend le texte qui remplace une balise (nom en minuscules, précédé de
 * « / » pour une fermante) ; le contenu des éléments de `skip` et les commentaires sont retirés.
 */
export function stripTags(
  html: string,
  onTag: (name: string) => string = () => '',
  skip: readonly string[] = [],
): string {
  // Minuscules ASCII seulement : mêmes positions que le texte d'origine
  const lower = skip.length ? html.replace(/[A-Z]+/g, (letters) => letters.toLowerCase()) : html;
  const never = new Set<string>();
  /** Position du texte cherché ; une recherche vaine n'est pas refaite. */
  const find = (wanted: string, from: number) => {
    if (never.has(wanted)) return -1;
    const at = lower.indexOf(wanted, from);
    if (at < 0) never.add(wanted);
    return at;
  };
  const parts: string[] = [];
  let from = 0;
  while (from < html.length) {
    const start = html.indexOf('<', from);
    if (start < 0) break;
    parts.push(html.slice(from, start));
    // « a < b » : signe gardé
    if (!/[a-z/!?]/i.test(html[start + 1] ?? '')) {
      parts.push('<');
      from = start + 1;
      continue;
    }
    if (html.startsWith('<!--', start)) {
      const comment = find('-->', start + 4);
      if (comment >= 0) {
        from = comment + 3;
        continue;
      }
    }
    const end = find('>', start + 1);
    if (end < 0) {
      from = start;
      break;
    }
    const name = /^\/?[a-z][a-z0-9:-]{0,40}/i.exec(html.slice(start + 1, start + 43))?.[0].toLowerCase() ??
      '';
    from = end + 1;
    if (skip.includes(name) && html[end - 1] !== '/') {
      const closing = find(`</${name}`, from);
      if (closing >= 0) {
        const closed = find('>', closing);
        from = closed < 0 ? html.length : closed + 1;
      }
      continue;
    }
    parts.push(onTag(name));
  }
  parts.push(html.slice(from));
  return parts.join('');
}

/** Fins de ligne sans espace, deux sauts de ligne de suite au plus, bords nets. */
export const tidyLines = (text: string) =>
  text.split('\n').map((line) => line.trimEnd()).join('\n').replace(/\n{3,}/g, '\n\n').trim();
