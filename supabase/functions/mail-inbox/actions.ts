// Actions que le tri relève dans un mail et ses pièces jointes lues (échéances, kilométrages,
// véhicules à créer, e-mail de contact, pièces livrées, facture fournisseur). Ce ne sont que des
// faits lus : la base les vérifie (propose_inbox_mail_actions), puis le bureau valide chacune ;
// rien ne s'applique sans lui.
import { z } from 'zod';
import type { ReadFile } from './attachments.ts';

/** Actions relevées par mail au plus. */
export const MAX_ACTIONS = 150;

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const text = (max: number) => z.string().trim().max(max);
const plate = z.string().trim().min(1).max(20);
const amount = z.number().min(0).max(1_000_000).nullable().default(null);

const actionSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('echeance'),
    immatriculation: plate,
    controle: z.enum(['ct', 'hayon', 'tachygraphe', 'antipollution']),
    date,
  }),
  z.object({
    type: z.literal('kilometrage'),
    immatriculation: plate,
    km: z.number().int().positive().max(4_999_999),
    date: z.union([date, z.literal('')]).default(''),
  }),
  z.object({
    type: z.literal('vehicule'),
    immatriculation: plate,
    marque: text(60).default(''),
    modele: text(60).default(''),
    genre: z.enum(['pl', 'vul', 'remorque', '']).default(''),
    annee: z.union([z.string().regex(/^(19|20)\d{2}$/), z.literal('')]).default(''),
  }),
  z.object({
    type: z.literal('email_contact'),
    email: z.email().max(254),
    libelle: text(60).default(''),
  }),
  z.object({
    type: z.literal('piece_recue'),
    reference: text(60).default(''),
    designation: text(200).min(1),
    quantite: z.number().positive().max(100_000).default(1),
    prix_achat: amount,
  }),
  z.object({
    type: z.literal('facture_fournisseur'),
    fichier: text(300).min(1),
    numero: text(60).default(''),
    montant_ttc: amount,
  }),
]);
export type MailAction = z.infer<typeof actionSchema>;

/** Liste d'actions du tri : une action mal formée est seulement ignorée, les autres sont gardées. */
export const actionsSchema = z
  .array(z.unknown())
  .default([])
  .transform((items) =>
    items.slice(0, MAX_ACTIONS).flatMap((item) => {
      const parsed = actionSchema.safeParse(item);
      return parsed.success ? [parsed.data] : [];
    })
  );

const nullableNumber = { anyOf: [{ type: 'number' }, { type: 'null' }] } as const;
const object = (properties: Record<string, unknown>) => ({
  type: 'object',
  properties,
  required: Object.keys(properties),
  additionalProperties: false,
});

/** Schéma des actions imposé à l'API (sortie structurée). */
export const ACTIONS_JSON_SCHEMA = {
  type: 'array',
  items: {
    anyOf: [
      object({
        type: { type: 'string', enum: ['echeance'] },
        immatriculation: { type: 'string' },
        controle: { type: 'string', enum: ['ct', 'hayon', 'tachygraphe', 'antipollution'] },
        date: { type: 'string', description: 'Prochaine échéance, AAAA-MM-JJ' },
      }),
      object({
        type: { type: 'string', enum: ['kilometrage'] },
        immatriculation: { type: 'string' },
        km: { type: 'integer' },
        date: { type: 'string', description: 'Jour du relevé AAAA-MM-JJ, ou vide' },
      }),
      object({
        type: { type: 'string', enum: ['vehicule'] },
        immatriculation: { type: 'string' },
        marque: { type: 'string' },
        modele: { type: 'string' },
        genre: { type: 'string', enum: ['pl', 'vul', 'remorque', ''] },
        annee: { type: 'string', description: 'AAAA, ou vide' },
      }),
      object({
        type: { type: 'string', enum: ['email_contact'] },
        email: { type: 'string' },
        libelle: { type: 'string' },
      }),
      object({
        type: { type: 'string', enum: ['piece_recue'] },
        reference: { type: 'string' },
        designation: { type: 'string' },
        quantite: { type: 'number' },
        prix_achat: { ...nullableNumber, description: 'Prix d’achat unitaire HT, ou null' },
      }),
      object({
        type: { type: 'string', enum: ['facture_fournisseur'] },
        fichier: { type: 'string', description: 'Nom du fichier joint, tel qu’annoncé' },
        numero: { type: 'string' },
        montant_ttc: nullableNumber,
      }),
    ],
  },
} as const;

/** Consignes du tri pour les actions (ajoutées à TRIAGE_SYSTEM). */
export const ACTIONS_SYSTEM = [
  'actions : ce que les fiches de l’atelier pourraient reprendre du mail et des pièces lues. Seulement',
  'des faits écrits, jamais devinés ; la base les vérifie et le bureau valide chacun.',
  '- echeance : prochaine échéance d’un contrôle d’un véhicule (ct, hayon, tachygraphe, antipollution),',
  '  c’est-à-dire la fin de validité, AAAA-MM-JJ ; hayon : le 1er du mois de l’étiquette. Date d’un',
  '  contrôle passé sans validité : rien.',
  '- kilometrage : kilométrage relevé d’un véhicule (entier), date du relevé si donnée, sinon vide.',
  '- vehicule : chaque véhicule d’une liste ou d’un document envoyé par un client : plaque, marque,',
  '  modèle, genre (pl : poids lourd, tracteur, porteur de plus de 3,5 t ; vul : utilitaire de 3,5 t au',
  '  plus ; remorque : remorque ou semi-remorque ; vide si inconnu), annee AAAA si donnée sinon vide.',
  '- email_contact : adresse donnée par l’expéditeur pour lui écrire (comptabilité, parc…), avec un',
  '  libellé court ; jamais une adresse de l’atelier.',
  '- piece_recue : chaque article livré d’un bon de livraison ou d’une facture de fournisseur :',
  '  référence, désignation, quantité, prix d’achat unitaire HT (null si absent). Pas pour un devis ni',
  '  une commande pas encore livrée.',
  '- facture_fournisseur : facture d’un fournisseur jointe et lue : nom du fichier, numéro, montant TTC.',
  `Plaque ou date incertaine : rien. ${MAX_ACTIONS} actions au plus. Sinon liste vide.`,
].join('\n');

/**
 * Factures fournisseur à garder pour les ranger sur les OR : PDF ou photo lus, nommés par une
 * action « facture_fournisseur » (une fois chacun).
 */
export function invoiceFiles(actions: readonly MailAction[], files: readonly ReadFile[]): ReadFile[] {
  const wanted = new Set(
    actions.flatMap((action) =>
      action.type === 'facture_fournisseur' ? [action.fichier.trim().toLowerCase()] : []
    ),
  );
  const seen = new Set<string>();
  return files.filter((file) => {
    const name = file.filename.trim().toLowerCase();
    if (!wanted.has(name) || seen.has(name) || (file.kind.kind !== 'pdf' && file.kind.kind !== 'image')) {
      return false;
    }
    seen.add(name);
    return true;
  });
}

/** Type du fichier gardé (PDF ou photo). */
export const storedMimeType = (file: ReadFile) =>
  file.kind.kind === 'image' ? file.kind.mediaType : 'application/pdf';

/** Emplacement d'une facture gardée dans R2. */
export function invoiceKey(now: Date, id: string, file: ReadFile): string {
  const month = String(now.getUTCMonth() + 1).padStart(2, '0');
  const extension = file.kind.kind === 'image' ? file.kind.mediaType.split('/')[1] : 'pdf';
  return `mail-invoice/${now.getUTCFullYear()}/${month}/${id}.${extension}`;
}
