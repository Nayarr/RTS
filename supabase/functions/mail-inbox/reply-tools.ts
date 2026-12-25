// Lectures permises à l'agent qui prépare une réponse. Le texte du mail vient de l'extérieur : ce que
// l'agent peut lire est donc borné ici, par le code, et non par ses seules consignes.
//   * expéditeur reconnu : uniquement SES données (chaque lecture est filtrée sur sa fiche) ;
//   * expéditeur inconnu : aucune donnée de client ;
//   * dans les deux cas : disponibilités de l'atelier sans nom ni motif, catalogue sans prix d'achat,
//     véhicules de location, coordonnées et tarifs. Jamais les congés de l'équipe ni les notes internes.
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { runTool, TOOL_DEFINITIONS } from '../agent/tools.ts';

/** Tables et vues d'un client, avec la colonne qui porte sa fiche. */
const CLIENT_TABLES: Record<string, string> = {
  v_clients_overview: 'id',
  vehicles: 'client_id',
  v_vehicles_overview: 'client_id',
  v_repair_orders_overview: 'client_id',
  v_invoices_overview: 'client_id',
  v_quotes_overview: 'client_id',
  v_appointments_overview: 'client_id',
  v_contracts_overview: 'client_id',
  v_contract_vehicle_status: 'client_id',
  v_rentals_overview: 'client_id',
};
/** Détails lus à partir d'un document déjà filtré (identifiant fourni par le code, jamais par l'agent). */
const CLIENT_DETAILS = new Set([
  'invoice_lines',
  'payments',
  'credit_notes',
  'quote_lines',
  'ro_lines',
  'ro_consumables',
  'subcontracts',
  'ro_events',
  'deadline_reminders',
]);
/** Tables sans donnée de client. */
const SHARED_TABLES = new Set([
  'service_packages',
  'fleet_vehicles',
  'company_settings',
  'labor_rates',
  'app_settings',
]);
const SHARED_FUNCTIONS = new Set(['search_parts']);

/**
 * Client de la base limité à un client de l'atelier (ou à aucun) : lecture seule, chaque table de
 * client filtrée sur sa fiche, toute autre table refusée.
 */
export function scopedDb(db: SupabaseClient, clientId: string | null): SupabaseClient {
  const denied = (name: string) => new Error(`lecture non permise pour une réponse (${name})`);
  return {
    from(table: string) {
      const column = CLIENT_TABLES[table];
      const allowed = SHARED_TABLES.has(table) || (clientId && (column || CLIENT_DETAILS.has(table)));
      if (!allowed) throw denied(table);
      return {
        select(columns: string, options?: { count?: 'exact'; head?: boolean }) {
          const query = db.from(table).select(columns, options);
          return column && clientId ? query.eq(column, clientId) : query;
        },
      };
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (!SHARED_FUNCTIONS.has(name)) throw denied(name);
      return db.rpc(name, args);
    },
  } as unknown as SupabaseClient;
}

/** Informations internes retirées de tout résultat (elles n'ont pas à figurer dans une réponse). */
const INTERNAL_KEYS = new Set([
  'notes',
  'abandon_reason',
  'revenue_ht',
  'purchase_price',
  'cost_ht',
  'suppliers',
  'heures_travaillees',
  'maintenance_note',
  'insurance_due_date',
  'expected_arrival',
  'late_tolerance',
  'overtime_start',
]);
export function withoutInternal(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutInternal);
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !INTERNAL_KEYS.has(key))
        .map(([key, item]) => [key, withoutInternal(item)]),
    );
  }
  return value;
}

const DAY_MS = 86_400_000;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'date attendue au format AAAA-MM-JJ')
  .refine((value) => Number.isFinite(Date.parse(`${value}T00:00:00Z`)), 'date invalide');
const periodSchema = z.object({ du: day, au: day }).refine(
  ({ du, au }) => {
    const days = (Date.parse(au) - Date.parse(du)) / DAY_MS;
    return days >= 0 && days <= 31;
  },
  { message: 'période invalide : « du » avant « au », 31 jours au plus' },
);

/** Créneaux libres et nombre de techniciens présents par jour : ni nom, ni client, ni motif d'absence. */
export function openDays(
  slots: readonly { slot_date: string; slot_time: string }[],
  technicians: readonly { id: string }[],
  leaves: readonly { technician_id: string; starts_on: string; ends_on: string }[],
) {
  const days = new Map<string, string[]>();
  for (const { slot_date, slot_time } of slots) {
    days.set(slot_date, [...(days.get(slot_date) ?? []), slot_time.slice(0, 5)]);
  }
  return [...days].flatMap(([date, heures_libres]) => {
    const absent = new Set(
      leaves.filter((leave) => leave.starts_on <= date && leave.ends_on >= date)
        .map((leave) => leave.technician_id),
    );
    const techniciens_presents = technicians.filter(({ id }) => !absent.has(id)).length;
    return techniciens_presents ? [{ date, heures_libres, techniciens_presents }] : [];
  });
}

async function read<T>(query: PromiseLike<{ data: unknown; error: { message: string } | null }>) {
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  return (data ?? []) as T;
}

/** Outils propres aux réponses : données de l'atelier résumées, sans nom de client ni de salarié. */
const OWN_TOOLS = {
  disponibilites: {
    description:
      'Créneaux libres de l’atelier sur une période (31 jours au plus) : par jour ouvert, heures de début libres et nombre de techniciens présents. Un jour absent de la liste est fermé ou complet.',
    input_schema: {
      type: 'object',
      properties: {
        du: { type: 'string', description: 'Date au format AAAA-MM-JJ' },
        au: { type: 'string', description: 'Date au format AAAA-MM-JJ' },
      },
      required: ['du', 'au'],
      additionalProperties: false,
    },
    async run(db: SupabaseClient, input: unknown) {
      const { du, au } = periodSchema.parse(input);
      const [slots, technicians, leaves] = await Promise.all([
        read<{ slot_date: string; slot_time: string }[]>(
          db.rpc('booking_free_slots', {
            p_from: du,
            p_days: (Date.parse(au) - Date.parse(du)) / DAY_MS + 1,
          }),
        ),
        read<{ id: string }[]>(
          db.from('technicians').select('id').eq('is_active', true).eq('exclude_from_planning', false),
        ),
        read<{ technician_id: string; starts_on: string; ends_on: string }[]>(
          db.from('leave_requests').select('technician_id, starts_on, ends_on')
            .eq('status', 'approved').eq('is_deleted', false).lte('starts_on', au).gte('ends_on', du),
        ),
      ]);
      return openDays(slots, technicians, leaves);
    },
  },
  locations_reservees: {
    description:
      'Périodes où les véhicules de location sont déjà pris (réservés ou sortis) : plaque, modèle, départ et retour prévu. À croiser avec l’outil flotte pour proposer un véhicule libre.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    run: (db: SupabaseClient) =>
      read<Record<string, unknown>[]>(
        db.from('v_rentals_overview').select('plate, brand, model, departure_at, planned_return_at')
          .in('status', ['reserved', 'active']).order('departure_at').limit(60),
      ),
  },
} as const;
type OwnTool = keyof typeof OWN_TOOLS;

/** Lectures de l'agent de la direction reprises telles quelles, sur la base limitée. */
const SHARED_TOOLS = ['flotte', 'catalogue', 'reglages_atelier'] as const;
const CLIENT_TOOLS = [
  'client',
  'vehicule',
  'ordres_reparation',
  'ordre_reparation',
  'rendez_vous',
  'factures',
  'facture',
  'factures_impayees',
  'devis',
  'devis_detail',
  'contrats_entretien',
  'echeances_vehicules',
  'locations',
] as const;

/** Descriptions qui ne valent que pour la direction, réécrites pour la réponse. */
const DESCRIPTIONS: Record<string, string> = {
  client:
    'Fiche du client qui écrit : coordonnées, remise, taux horaire, reste dû, factures en retard, véhicules, derniers OR, factures non soldées.',
  catalogue: 'Cherche dans le catalogue des pièces (désignation, marque, références, prix de vente) et des ' +
    'forfaits (nom, catégorie, temps barème, prix).',
  flotte: 'Véhicules de location de RTS : plaque, marque, modèle, catégorie (tractor, trailer, van, car), ' +
    'en maintenance, tarif journalier, prêtable.',
  reglages_atelier:
    'Réglages de l’entreprise : coordonnées, délai de paiement, validité des devis, TVA, taux horaires de ' +
    'main-d’œuvre, horaires de l’atelier, tarifs du dépannage.',
  echeances_vehicules:
    'Échéances des véhicules du client qui écrit, dépassées ou à venir dans les N jours (365 au plus) : ' +
    'contrôle technique (ct), contrôle hayon (hayon, au mois), antipollution, rendez-vous déjà prévu.',
};

interface ToolDefinition {
  name: string;
  description: string;
  input_schema: { type: 'object'; [key: string]: unknown };
}
const definitions = (names: readonly string[]): ToolDefinition[] => [
  ...TOOL_DEFINITIONS.filter((tool) => names.includes(tool.name)).map((tool) => ({
    ...tool,
    description: DESCRIPTIONS[tool.name] ?? `${tool.description} Seulement pour le client qui écrit.`,
    // La fiche est celle de l'expéditeur : aucun nom à donner
    ...(tool.name === 'client'
      ? { input_schema: { type: 'object' as const, properties: {}, additionalProperties: false } }
      : {}),
  })),
  ...Object.entries(OWN_TOOLS).map(([name, { description, input_schema }]) => ({
    name,
    description,
    input_schema: input_schema as ToolDefinition['input_schema'],
  })),
];
const KNOWN_TOOLS = definitions([...CLIENT_TOOLS, ...SHARED_TOOLS]);
const STRANGER_TOOLS = definitions(SHARED_TOOLS);

/** Outils proposés à l'agent selon que l'expéditeur est reconnu ou non. */
export const replyTools = (clientId: string | null): ToolDefinition[] =>
  clientId ? KNOWN_TOOLS : STRANGER_TOOLS;

/** Exécute une lecture pour la réponse à ce client (ou à un inconnu) ; une erreur reste lisible. */
export async function runReplyTool(
  db: SupabaseClient,
  clientId: string | null,
  name: string,
  input: unknown,
): Promise<{ content: string; is_error: boolean }> {
  if (!replyTools(clientId).some((tool) => tool.name === name)) {
    return { content: 'Outil indisponible', is_error: true };
  }
  if (Object.hasOwn(OWN_TOOLS, name)) {
    try {
      return { content: JSON.stringify(await OWN_TOOLS[name as OwnTool].run(db, input)), is_error: false };
    } catch (error) {
      const message = error instanceof z.ZodError
        ? `Paramètres invalides : ${error.issues[0]?.message ?? ''}`
        : 'Lecture impossible';
      return { content: message, is_error: true };
    }
  }
  // Fiche du client : le filtre de la base la désigne déjà, le nom cherché accepte donc tout
  const result = await runTool(scopedDb(db, clientId), name, name === 'client' ? { nom: '%' } : input);
  if (result.is_error) return result;
  try {
    return { ...result, content: JSON.stringify(withoutInternal(JSON.parse(result.content))) };
  } catch {
    // Phrase simple (« Aucun OR… »)
    return result;
  }
}
