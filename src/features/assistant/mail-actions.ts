// Actions proposées par l'agent d'après un mail et ses pièces jointes (échéances, kilométrage,
// véhicules, e-mail de contact, pièces reçues, consommables, facture fournisseur). La base les a
// vérifiées ; le bureau coche celles à appliquer, rien ne s'applique sans lui.
import type { Database } from '@/types/database';

type ActionRow = Database['public']['Tables']['inbox_mail_actions']['Row'];

export type MailActionKind =
  | 'deadline'
  | 'mileage'
  | 'vehicle'
  | 'contact_email'
  | 'part_received'
  | 'consumable_stock'
  | 'supplier_invoice';
export type MailActionStatus = 'proposed' | 'blocked' | 'applied' | 'dismissed' | 'failed';

export type MailAction = Pick<ActionRow, 'id' | 'position' | 'title' | 'detail' | 'note' | 'decided_at'> & {
  kind: MailActionKind;
  status: MailActionStatus;
  payload: MailActionPayload;
  decider: { full_name: string } | null;
};

/** Ce que la carte lit dans la proposition (le reste ne sert qu'à la base). */
export interface MailActionPayload {
  plate?: string;
  brand?: string | null;
  model?: string | null;
  vehicle_type?: 'pl' | 'vul' | 'remorque' | null;
  year?: number | null;
  /** Pièce sans commande, facture sans OR : le bureau choisit l'OR. */
  needs_ro?: boolean;
}

/** Choix du bureau pour une action : véhicule corrigé, OR choisi. */
export interface MailActionChoice {
  plate?: string;
  brand?: string;
  model?: string;
  vehicle_type?: 'pl' | 'vul' | 'remorque';
  year?: string;
  repair_order_id?: string;
}

export const MAIL_ACTION_GROUPS: { kind: MailActionKind; label: string; more: string }[] = [
  { kind: 'deadline', label: 'Échéances', more: 'échéance' },
  { kind: 'mileage', label: 'Kilométrage', more: 'kilométrage' },
  { kind: 'vehicle', label: 'Véhicules à créer', more: 'véhicule' },
  { kind: 'part_received', label: 'Pièces reçues', more: 'pièce' },
  { kind: 'consumable_stock', label: 'Consommables en stock', more: 'consommable' },
  { kind: 'supplier_invoice', label: 'Facture fournisseur', more: 'facture' },
  { kind: 'contact_email', label: 'Nouvel e-mail de contact', more: 'e-mail' },
];

/** Lignes montrées par groupe avant « + N autres ». */
export const GROUP_PREVIEW = 4;

const plural = (count: number, word: string, words = `${word}s`) => `${count} ${count > 1 ? words : word}`;

export const moreLabel = (count: number, word: string) =>
  `+ ${count} ${count > 1 ? `autres ${word}s` : `autre ${word}`}`;

export const needsRo = (action: Pick<MailAction, 'payload'>) => action.payload.needs_ro === true;

/** Cochées par défaut : toutes les propositions, sauf celles qui attendent un OR. */
export const defaultChecked = (actions: readonly MailAction[]) =>
  new Set(
    actions.filter((action) => action.status === 'proposed' && !needsRo(action)).map((action) => action.id),
  );

/** Encore à décider par le bureau. */
export const isPending = (actions: readonly Pick<MailAction, 'status'>[]) =>
  actions.some((action) => action.status === 'proposed');

const DONE_WORDS: Record<MailActionKind, [string, string]> = {
  deadline: ['échéance', 'échéances'],
  mileage: ['kilométrage', 'kilométrages'],
  vehicle: ['véhicule créé', 'véhicules créés'],
  contact_email: ['e-mail ajouté', 'e-mails ajoutés'],
  part_received: ['pièce reçue', 'pièces reçues'],
  consumable_stock: ['consommable en stock', 'consommables en stock'],
  supplier_invoice: ['facture rangée', 'factures rangées'],
};

/** « 6 échéances · 2 véhicules créés · 1 écartée · 1 non appliquée » */
export function decisionSummary(actions: readonly MailAction[]): string {
  const parts = MAIL_ACTION_GROUPS.flatMap(({ kind }) => {
    const count = actions.filter((action) => action.kind === kind && action.status === 'applied').length;
    const [one, many] = DONE_WORDS[kind];
    return count ? [`${count} ${count > 1 ? many : one}`] : [];
  });
  const dismissed = actions.filter((action) => action.status === 'dismissed').length;
  const failed = actions.filter((action) => action.status === 'failed').length;
  if (dismissed) parts.push(plural(dismissed, 'écartée', 'écartées'));
  if (failed) parts.push(plural(failed, 'non appliquée', 'non appliquées'));
  return parts.join(' · ');
}

/** Choix envoyés à la base : seulement ceux des actions cochées, champs vides retirés. */
export function choicesFor(
  ids: readonly string[],
  choices: Readonly<Record<string, MailActionChoice>>,
): Record<string, MailActionChoice> {
  const result: Record<string, MailActionChoice> = {};
  for (const id of ids) {
    const choice = choices[id];
    if (!choice) continue;
    const kept = Object.fromEntries(
      Object.entries(choice).filter(([, value]) => typeof value === 'string' && value.trim() !== ''),
    ) as MailActionChoice;
    if (Object.keys(kept).length) result[id] = kept;
  }
  return result;
}
