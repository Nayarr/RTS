import { assertEquals, assertStringIncludes } from '@std/assert';
import { invoiceFiles, invoiceKey, MAX_ACTIONS, storedMimeType } from './actions.ts';
import type { ReadFile } from './attachments.ts';
import { parseTriage, TRIAGE_JSON_SCHEMA, TRIAGE_SYSTEM } from './triage.ts';

const triage = (actions: unknown[]) =>
  parseTriage(JSON.stringify({
    category: 'fournisseur',
    urgency: 'faible',
    summary: 'Livraison 4471',
    needs_reply: false,
    actions,
    pieces_jointes: [],
  }));

Deno.test('actions du tri : chaque type lu, entrée mal formée ignorée sans perdre les autres', () => {
  const parsed = triage([
    { type: 'echeance', immatriculation: 'AB-123-CD', controle: 'tachygraphe', date: '2027-05-02' },
    { type: 'kilometrage', immatriculation: 'AB-123-CD', km: 412300, date: '' },
    {
      type: 'vehicule',
      immatriculation: 'GH-482-TK',
      marque: 'Scania',
      modele: 'R 450',
      genre: 'pl',
      annee: '2023',
    },
    { type: 'email_contact', email: 'compta@dupont.fr', libelle: 'Compta' },
    {
      type: 'piece_recue',
      reference: 'W 711/80',
      designation: 'Filtre à huile',
      quantite: 2,
      prix_achat: 18.5,
    },
    { type: 'facture_fournisseur', fichier: 'F-88213.pdf', numero: 'F-88213', montant_ttc: 734.88 },
    // Ignorées : date illisible, type inconnu, e-mail invalide, kilométrage négatif
    { type: 'echeance', immatriculation: 'AB-123-CD', controle: 'ct', date: 'mai 2027' },
    { type: 'supprimer_client', id: 'x' },
    { type: 'email_contact', email: 'pas un e-mail', libelle: '' },
    { type: 'kilometrage', immatriculation: 'AB-123-CD', km: -4, date: '' },
  ]);
  assertEquals(parsed?.actions.map((action) => action.type), [
    'echeance',
    'kilometrage',
    'vehicule',
    'email_contact',
    'piece_recue',
    'facture_fournisseur',
  ]);
  assertEquals(parsed?.actions[4], {
    type: 'piece_recue',
    reference: 'W 711/80',
    designation: 'Filtre à huile',
    quantite: 2,
    prix_achat: 18.5,
  });
  // Liste bornée
  const many = Array.from({ length: MAX_ACTIONS + 20 }, () => ({
    type: 'kilometrage',
    immatriculation: 'AB-123-CD',
    km: 1000,
    date: '',
  }));
  assertEquals(triage(many)?.actions.length, MAX_ACTIONS);
});

Deno.test('actions du tri : schéma imposé et consignes (jamais d’écriture libre)', () => {
  assertEquals(TRIAGE_JSON_SCHEMA.required.includes('actions'), true);
  assertEquals(
    TRIAGE_JSON_SCHEMA.properties.actions.items.anyOf.map((item) =>
      (item.properties.type as { enum: string[] }).enum[0]
    ),
    ['echeance', 'kilometrage', 'vehicule', 'email_contact', 'piece_recue', 'facture_fournisseur'],
  );
  assertStringIncludes(TRIAGE_SYSTEM, 'le bureau valide chacun');
});

Deno.test('factures fournisseur gardées : PDF ou photo nommés par une action, une fois chacun', () => {
  const file = (filename: string, kind: ReadFile['kind']): ReadFile => ({
    filename,
    bytes: new Uint8Array([1, 2, 3]),
    kind,
  });
  const files = [
    file('F-88213.pdf', { kind: 'pdf' }),
    file('BL-4471.pdf', { kind: 'pdf' }),
    file('facture.jpg', { kind: 'image', mediaType: 'image/jpeg' }),
    file('tarif.xlsx', { kind: 'xlsx' }),
  ];
  const kept = invoiceFiles([
    { type: 'facture_fournisseur', fichier: 'f-88213.PDF ', numero: '', montant_ttc: null },
    { type: 'facture_fournisseur', fichier: 'F-88213.pdf', numero: '', montant_ttc: null },
    { type: 'facture_fournisseur', fichier: 'facture.jpg', numero: '', montant_ttc: null },
    { type: 'facture_fournisseur', fichier: 'tarif.xlsx', numero: '', montant_ttc: null },
  ], files);
  assertEquals(kept.map((f) => f.filename), ['F-88213.pdf', 'facture.jpg']);
  assertEquals(kept.map(storedMimeType), ['application/pdf', 'image/jpeg']);
  assertEquals(
    invoiceKey(new Date('2026-12-12T10:00:00Z'), 'id-1', kept[1]),
    'mail-invoice/2026/12/id-1.jpeg',
  );
});
