import { assert, assertEquals, assertFalse, assertStringIncludes } from '@std/assert';
import { strToU8, zipSync } from 'fflate';
import { stripTags, xmlElements } from './html.ts';
import { htmlToText, mailBody, MAX_BODY_CHARS, parseAddress } from './inbox.ts';
import {
  DAILY_LIMIT,
  notesRefusal,
  overTriageLimit,
  readBounded,
  readJson,
  SENDER_DAILY_LIMIT,
} from './limits.ts';
import { docxText, htmlText, MAX_UNZIPPED_BYTES, odfText, pptxText, rtfText, xlsxText } from './office.ts';

/** Marge large pour une CI lente : une lecture en temps quadratique prendrait des minutes. */
const MAX_MS = 3_000;
function quick(label: string, work: () => unknown) {
  const start = performance.now();
  work();
  const spent = performance.now() - start;
  assert(spent < MAX_MS, `${label} : ${Math.round(spent)} ms`);
}
const bytes = (text: string) => new TextEncoder().encode(text);
const zip = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));

Deno.test('mail mal formé : lu en un temps proportionnel à sa taille', () => {
  const size = 1_000_000;
  for (
    const piece of ['<script>', '<style ', '<', '<!--', '<head', '&', ' ', '\t', '</script', '<p', '\r\n \n']
  ) {
    const html = piece.repeat(Math.ceil(size / piece.length));
    quick(`HTML « ${piece} »`, () => mailBody({ html }));
    quick(`texte « ${piece} »`, () => mailBody({ text: `a${html}b` }));
    quick(`page « ${piece} »`, () => htmlText(bytes(html)));
  }
  quick('adresse', () => parseAddress(`"${' '.repeat(500_000)}`));
});

Deno.test('pièce bureautique mal formée : lue en un temps proportionnel à sa taille', () => {
  const many = (piece: string) => piece.repeat(Math.ceil(2_000_000 / piece.length));
  for (const piece of ['<w:tbl>', '<w:p>', '<w:p ', '<w:t>', '<w:tbl><w:tr>']) {
    quick(`Word « ${piece} »`, () => docxText(zip({ 'word/document.xml': many(piece) })));
  }
  for (const piece of ['<row>', '<row ', '<row><c ', '<c>', '<row><c t="s"><v>']) {
    quick(`Excel « ${piece} »`, () => xlsxText(zip({ 'xl/worksheets/sheet1.xml': many(piece) })));
  }
  for (const piece of ['<si>', '<t>']) {
    quick(`Excel « ${piece} »`, () => xlsxText(zip({ 'xl/sharedStrings.xml': many(piece) })));
  }
  for (const piece of ['<table:table-row>', '<table:table-cell ', '<text:p>', '<text:s ', '<text:h ']) {
    quick(`OpenDocument « ${piece} »`, () => odfText(zip({ 'content.xml': many(piece) })));
  }
  quick('PowerPoint', () => pptxText(zip({ 'ppt/slides/slide1.xml': many('<a:p>') })));
  for (const piece of ['{\\info ', '{', '}', '{\\fonttbl{', '\\', "\\'"]) {
    quick(`RTF « ${piece} »`, () => rtfText(bytes(`{\\rtf1 ${many(piece)}`)));
  }
});

Deno.test('classeur : colonne très lointaine ou texte partagé répété, mémoire bornée', () => {
  const row = (cells: string) => `<worksheet><sheetData>${cells}</sheetData></worksheet>`;
  assertEquals(
    xlsxText(zip({
      'xl/worksheets/sheet1.xml': row(
        '<row><c r="A1"><v>1</v></c><c r="ZZZZZZ1"><v>2</v></c></row>',
      ),
    })),
    'Feuille « Feuille 1 »\n1',
  );
  const text = xlsxText(zip({
    'xl/sharedStrings.xml': `<sst><si><t>${'a'.repeat(1_000_000)}</t></si></sst>`,
    'xl/worksheets/sheet1.xml': row('<row><c t="s"><v>0</v></c></row>'.repeat(400)),
  }));
  assert((text ?? '').length < 40_000);
});

Deno.test('archive : taille décompressée bornée toutes parties comprises', () => {
  const sheet = (value: string) =>
    `<worksheet><row><c t="inlineStr"><is><t>${value}</t></is></c></row>${
      ' '.repeat(MAX_UNZIPPED_BYTES / 2)
    }</worksheet>`;
  const text = xlsxText(zip({
    'xl/worksheets/sheet1.xml': sheet('première'),
    'xl/worksheets/sheet2.xml': sheet('deuxième'),
    'xl/worksheets/sheet3.xml': sheet('troisième'),
  })) ?? '';
  assertStringIncludes(text, 'première');
  assertFalse(text.includes('troisième'));
});

Deno.test('balises : élément ignoré, commentaire, signe « < » isolé et balise coupée', () => {
  assertEquals(
    htmlToText('<HEAD><title>x</title></HEAD><header>Bonjour</header><!-- <b>non</b> --> 3 < 5 <b>oui</b>'),
    'Bonjour 3 < 5 oui',
  );
  // <style> jamais fermé : le texte du mail n'est pas perdu
  assertStringIncludes(htmlToText('<style>Bonjour<p>Merci</p>'), 'Merci');
  assertEquals(stripTags('fin <a href="'), 'fin <a href="');
  assertEquals([...xmlElements('<a x="1">b</a><ab>c</ab><a/><a>d</a>', 'a')].map((item) => item.inner), [
    'b',
    '',
    'd',
  ]);
  const long = mailBody({ html: `<p>${'mot '.repeat(20_000)}</p>` });
  assert(long.length <= MAX_BODY_CHARS && long.endsWith('[mail coupé]'));
});

Deno.test('RTF : groupes imbriqués écartés en entier, accolades échappées gardées', () => {
  assertEquals(
    rtfText(
      bytes(String.raw`{\rtf1{\*\generator {\a {\b {\c x}}}}{\info{\author Jean}}Prix \{HT\}{\b  gras}}`),
    ),
    'Prix {HT} gras',
  );
});

Deno.test('lecture bornée : abandonnée dès que la taille permise est dépassée', async () => {
  let sent = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(controller) {
      sent += 1_000;
      controller.enqueue(new Uint8Array(1_000));
    },
  });
  assertEquals(await readBounded({ body: endless }, 10_000), null);
  assert(sent < 20_000);
  assertEquals(await readBounded(new Response('abc'), 3), bytes('abc'));
  assertEquals(await readBounded({ body: null }, 3), new Uint8Array());
  assertEquals(await readJson(new Response('{"a":1}'), 100), { a: 1 });
  assertEquals(await readJson(new Response('{"a":1}'), 3), null);
  assertEquals(await readJson(new Response('non'), 100), null);
});

Deno.test('quotas : un seul expéditeur ne vide pas le quota de tous', () => {
  assertFalse(overTriageLimit({ total: 100, sender: SENDER_DAILY_LIMIT - 1 }));
  assert(overTriageLimit({ total: 100, sender: SENDER_DAILY_LIMIT }));
  assert(overTriageLimit({ total: DAILY_LIMIT, sender: 0 }));
});

Deno.test('appel refusé : n’efface pas le suivi d’un appel authentique récent, noté au plus toutes les 10 minutes', () => {
  const now = Date.parse('2026-12-21T12:00:00Z');
  const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
  assertFalse(notesRefusal(null, false, now));
  assert(notesRefusal(null, true, now));
  assertFalse(notesRefusal({ result: 'stored', received_at: ago(60) }, true, now));
  assert(notesRefusal({ result: 'stored', received_at: ago(13 * 60) }, true, now));
  assertFalse(notesRefusal({ result: 'bad_signature', received_at: ago(5) }, true, now));
  assert(notesRefusal({ result: 'bad_signature', received_at: ago(15) }, true, now));
});
