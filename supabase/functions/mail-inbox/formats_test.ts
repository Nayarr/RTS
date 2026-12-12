import { assert, assertEquals, assertStringIncludes } from '@std/assert';
import { strToU8, zipSync } from 'fflate';
import { extractText, readableKind, type TextKind, withSummaries } from './attachments.ts';
import { htmlText, legacyOfficeText, odfText, pptxText, rtfText } from './office.ts';
import { MAX_DETAIL_LINES, parseTriage, TRIAGE_JSON_SCHEMA, TRIAGE_SYSTEM } from './triage.ts';
import { replyRequest } from './reply.ts';

const zip = (parts: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])));

Deno.test('formats : PowerPoint, OpenDocument, RTF, HTML, anciens Office et fichiers de données reconnus', () => {
  const kinds: [string, string | null, TextKind][] = [
    ['offre.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'pptx'],
    ['offre.PPTX', 'application/octet-stream', 'pptx'],
    ['commande.odt', 'application/vnd.oasis.opendocument.text', 'odf'],
    ['parc.ods', null, 'odf'],
    ['bilan.odp', null, 'odf'],
    ['lettre.rtf', 'text/rtf', 'rtf'],
    ['page.htm', 'text/html', 'html'],
    ['vieux.doc', 'application/msword', 'legacy'],
    ['vieux.xls', 'application/octet-stream', 'legacy'],
    ['vieux.ppt', 'application/vnd.ms-powerpoint', 'legacy'],
    ['macro.xlsm', null, 'xlsx'],
    ['notes.md', 'text/markdown', 'text'],
    ['export.json', 'application/json', 'text'],
    ['flux.xml', 'application/xml', 'text'],
    ['export.tsv', null, 'text'],
  ];
  for (const [filename, content_type, kind] of kinds) {
    assertEquals(readableKind({ filename, content_type }), { kind }, filename);
  }
  // CSV annoncé comme ancien Excel : lu en texte, pas comme fichier binaire
  assertEquals(readableKind({ filename: 'parc.csv', content_type: 'application/vnd.ms-excel' }), {
    kind: 'text',
  });
  // Archives et exécutables : jamais lus
  assertEquals(readableKind({ filename: 'a.zip', content_type: 'application/zip' }), null);
  assertEquals(readableKind({ filename: 'a.exe', content_type: 'application/octet-stream' }), null);
});

Deno.test('PowerPoint : diapositives dans l’ordre, numérotées, même au-delà de 9', () => {
  const slide = (...lines: string[]) =>
    `<p:sld><p:cSld><p:spTree>${
      lines.map((line) => `<a:p><a:r><a:t>${line}</a:t></a:r></a:p>`).join('')
    }</p:spTree></p:cSld></p:sld>`;
  const bytes = zip({
    'ppt/slides/slide10.xml': slide('Fin'),
    'ppt/slides/slide1.xml': slide('Offre flotte', 'Tarifs 2027 &amp; options'),
    'ppt/slides/slide2.xml': slide('Vidange : 180 €'),
    'ppt/presentation.xml': '<p:presentation/>',
  });
  assertEquals(
    pptxText(bytes),
    'Diapositive 1\nOffre flotte\nTarifs 2027 & options\n\nDiapositive 2\nVidange : 180 €\n\nDiapositive 3\nFin',
  );
  assertEquals(extractText('pptx', bytes), pptxText(bytes));
  assertEquals(pptxText(new Uint8Array([1, 2, 3])), null);
});

Deno.test('OpenDocument : texte, titres, espaces et classeur ligne par ligne', () => {
  const content = `<office:document-content><office:body><office:text>
    <text:h text:outline-level="1">Bon de commande n° 42</text:h>
    <text:p>Livraison<text:s text:c="2"/>le 15/01</text:p>
    <table:table>
      <table:table-row><table:table-cell><text:p>Réf.</text:p></table:table-cell><table:table-cell><text:p>Désignation</text:p></table:table-cell><table:table-cell><text:p>Qté</text:p></table:table-cell></table:table-row>
      <table:table-row><table:table-cell><text:p>FH-12</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1"><text:p>Filtre à huile</text:p></table:table-cell><table:table-cell><text:p>2</text:p></table:table-cell><table:table-cell table:number-columns-repeated="1000"/></table:table-row>
    </table:table>
  </office:text></office:body></office:document-content>`;
  const text = odfText(
    zip({ 'content.xml': content, 'mimetype': 'application/vnd.oasis.opendocument.text' }),
  );
  assertEquals(
    text,
    'Bon de commande n° 42\nLivraison  le 15/01\nRéf. | Désignation | Qté\nFH-12 | Filtre à huile | 2',
  );
  assertEquals(odfText(zip({ 'mimetype': 'x' })), null);
});

Deno.test('RTF : mise en forme retirée, accents et Unicode rendus, polices ignorées', () => {
  const rtf = String.raw`{\rtf1\ansi\deff0{\fonttbl{\f0 Arial;}}{\colortbl;\red0\green0\blue0;}
\f0\fs22 Pi\'e8ces re\'e7ues :\par
Plaquettes de frein\tab 4\par
Prix \u8364? 120\par}`;
  assertEquals(
    rtfText(new TextEncoder().encode(rtf)),
    'Pièces reçues :\nPlaquettes de frein | 4\nPrix € 120',
  );
  assertEquals(rtfText(new TextEncoder().encode('pas du rtf')), null);
});

Deno.test('HTML : scripts et styles retirés, cellules séparées, blocs à la ligne', () => {
  const html = `<html><head><style>p{color:red}</style></head><body><script>alert(1)</script>
<h1>Liste du parc</h1><table><tr><td>GH-482-TK</td><td>Renault T</td></tr><tr><td>AB-123-CD</td><td>Volvo FH</td></tr></table>
<p>Total&nbsp;: 2 v&eacute;hicules</p></body></html>`;
  const text = htmlText(new TextEncoder().encode(html)) ?? '';
  assertStringIncludes(text, 'Liste du parc');
  assertStringIncludes(text, 'GH-482-TK | Renault T |');
  assertStringIncludes(text, 'AB-123-CD | Volvo FH |');
  assertStringIncludes(text, 'Total : 2 véhicules');
  assert(!text.includes('alert') && !text.includes('color:red'));
});

Deno.test('ancien Office : texte lisible repris (Unicode ou Windows-1252), bruit et noms de parties écartés', () => {
  const utf16 = (text: string) => {
    const bytes = new Uint8Array(text.length * 2);
    [...text].forEach((char, index) => (bytes[index * 2] = char.charCodeAt(0)));
    return bytes;
  };
  const noise = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0, 1, 2, 3, 0xff, 0xfe]);
  const doc = new Uint8Array([
    ...noise,
    ...utf16('Root Entry'),
    0,
    0,
    ...utf16('Commande 2027-118'),
    0,
    0,
    ...utf16('Filtre à air x 3'),
    0,
    0,
    ...utf16('Filtre à air x 3'),
    ...noise,
  ]);
  assertEquals(legacyOfficeText(doc), 'Commande 2027-118\nFiltre à air x 3');
  // Presque rien de lisible : rien n'est joint
  assertEquals(legacyOfficeText(noise), null);
});

Deno.test('tri : détail demandé par pièce (articles d’un bon de commande, véhicules d’une liste)', () => {
  const piece =
    (TRIAGE_JSON_SCHEMA.properties.pieces_jointes as unknown as { items: { required: string[] } }).items;
  assertEquals(piece.required, ['fichier', 'resume', 'detail']);
  assertStringIncludes(TRIAGE_SYSTEM, 'une ligne par article');
  assertStringIncludes(TRIAGE_SYSTEM, 'une ligne par véhicule');

  const dash = String.fromCharCode(0x2014);
  const lines = Array.from({ length: MAX_DETAIL_LINES + 5 }, (_, index) => `Véhicule ${index + 1}`);
  const parsed = parseTriage(JSON.stringify({
    category: 'fournisseur',
    urgency: 'normale',
    summary: 'Liste du parc',
    needs_reply: false,
    renouvellements: [],
    pieces_jointes: [
      {
        fichier: 'commande.pdf',
        resume: 'Bon de commande n° 42',
        detail: [`Réf. FH-12 ${dash} Filtre à huile x 2`, '  ', 'Total HT : 37,00 €'],
      },
      { fichier: 'parc.xlsx', resume: 'Liste de 85 véhicules', detail: lines },
    ],
  }));
  assertEquals(parsed?.pieces_jointes[0].detail, ['Réf. FH-12, Filtre à huile x 2', 'Total HT : 37,00 €']);
  assertEquals(parsed?.pieces_jointes[1].detail.length, MAX_DETAIL_LINES);
  // Ancienne réponse sans détail : acceptée, détail vide
  assertEquals(
    parseTriage(JSON.stringify({
      category: 'fournisseur',
      urgency: 'normale',
      summary: 'x',
      needs_reply: false,
      renouvellements: [],
      pieces_jointes: [{ fichier: 'a.pdf', resume: 'Facture' }],
    }))?.pieces_jointes[0].detail,
    [],
  );
});

Deno.test('détail rangé avec le résumé sur la pièce gardée, et donné à l’agent qui prépare la réponse', () => {
  const saved = withSummaries(
    [
      { filename: 'Commande.PDF', content_type: 'application/pdf' },
      { filename: 'photo.jpg', content_type: 'image/jpeg' },
      { filename: 'vide.txt', content_type: 'text/plain' },
    ],
    [
      {
        fichier: 'commande.pdf',
        resume: 'Bon de commande n° 42',
        detail: ['FH-12 · Filtre à huile x 2', ' '],
      },
      { fichier: 'vide.txt', resume: 'Fichier vide', detail: [] },
    ],
  );
  assertEquals(saved, [
    {
      filename: 'Commande.PDF',
      content_type: 'application/pdf',
      summary: 'Bon de commande n° 42',
      detail: ['FH-12 · Filtre à huile x 2'],
    },
    { filename: 'photo.jpg', content_type: 'image/jpeg' },
    { filename: 'vide.txt', content_type: 'text/plain', summary: 'Fichier vide' },
  ]);

  const request = replyRequest({
    today: '2026-12-12',
    company: 'RTS',
    mailbox: 'atelier@rapidtruckservice.fr',
    fromName: 'Fournisseur',
    fromAddress: 'commandes@fournisseur.fr',
    clientName: null,
    subject: 'Commande',
    body: 'Ci-joint',
    summary: 'Commande livrée',
    attachments: [{
      filename: 'commande.pdf',
      summary: 'Bon de commande n° 42',
      detail: ['FH-12 · Filtre à huile x 2'],
    }],
  });
  assertStringIncludes(
    request,
    'Pièce jointe « commande.pdf » : Bon de commande n° 42\n  - FH-12 · Filtre à huile x 2',
  );
});
