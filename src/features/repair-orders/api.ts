import { PDF_TYPE } from '@/features/files/api';
import { supabase } from '@/lib/supabase';
import type { Tables, TablesUpdate } from '@/types/database';
import type { RepairOrderStatus, VehicleType } from './constants';
import { nameRank, normalizeKey } from './constants';
import type { InspectionData } from './inspection';

type OverviewRow = Tables<'v_repair_orders_overview'>;
type Guaranteed =
  | 'id'
  | 'number'
  | 'status'
  | 'vehicle_id'
  | 'vehicle_type'
  | 'plate'
  | 'requested_work'
  | 'created_at'
  | 'worked_seconds'
  | 'declared_hours'
  | 'missing_photo_labels';

/** Ligne de la vue des OR ; les colonnes toujours renseignées sont typées non nulles. */
export type RepairOrderOverview = Omit<OverviewRow, Guaranteed> & {
  [K in Guaranteed]: NonNullable<OverviewRow[K]>;
} & {
  /** OR en pause : accord du client demandé pour un travail en plus (fiche de l'OR seulement). */
  awaiting_approval_since?: string | null;
};

export type RoLine = Tables<'ro_lines'>;
/** Photo de l'OR ; `author_name` : qui l'a prise (visionneuse). */
export type RoPhoto = Tables<'ro_photos'> & {
  author_name?: string | null;
  /** Document PDF (contrôle technique, étiquette) plutôt qu'une photo : vignette sans aperçu. */
  is_pdf?: boolean;
};
export type RoEvent = Tables<'ro_events'> & { actor_name: string | null };
export type TimeEntry = Tables<'time_entries'>;

export interface RepairOrderDetail {
  order: RepairOrderOverview;
  lines: RoLine[];
  photos: RoPhoto[];
  inspection: InspectionData | null;
  timeEntries: TimeEntry[];
}

export interface TechnicianOption {
  id: string;
  display_name: string;
  color: string | null;
}

// ---------------------------------------------------------------- Lecture

export async function fetchRepairOrders(): Promise<RepairOrderOverview[]> {
  const { data, error } = await supabase
    .from('v_repair_orders_overview')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data as RepairOrderOverview[];
}

export async function fetchRepairOrder(id: string): Promise<RepairOrderDetail | null> {
  const [order, lines, photos, inspection, timeEntries, pause] = await Promise.all([
    supabase.from('v_repair_orders_overview').select('*').eq('id', id).maybeSingle(),
    supabase.from('ro_lines').select('*').eq('repair_order_id', id).order('kind').order('position'),
    supabase
      .from('ro_photos')
      .select('*, author:profiles(full_name), file:files(mime_type)')
      .eq('repair_order_id', id)
      .order('taken_at'),
    supabase.from('inspections').select('data').eq('repair_order_id', id).maybeSingle(),
    supabase.from('time_entries').select('*').eq('repair_order_id', id).order('started_at'),
    supabase.from('repair_orders').select('awaiting_approval_since').eq('id', id).maybeSingle(),
  ]);
  for (const result of [order, lines, photos, inspection, timeEntries, pause])
    if (result.error) throw result.error;
  if (!order.data) return null;
  return {
    order: {
      ...(order.data as RepairOrderOverview),
      awaiting_approval_since: pause.data?.awaiting_approval_since ?? null,
    },
    lines: lines.data ?? [],
    photos: (photos.data ?? []).map(({ author, file, ...photo }) => ({
      ...photo,
      author_name: author?.full_name ?? null,
      is_pdf: file?.mime_type === PDF_TYPE,
    })),
    inspection: (inspection.data?.data as InspectionData | undefined) ?? null,
    timeEntries: timeEntries.data ?? [],
  };
}

/** Historique de l'OR (bureau uniquement), avec le nom de l'auteur. */
export async function fetchRepairOrderEvents(id: string): Promise<RoEvent[]> {
  const { data, error } = await supabase
    .from('ro_events')
    .select('*, actor:profiles(full_name)')
    .eq('repair_order_id', id)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data.map(({ actor, ...event }) => ({ ...event, actor_name: actor?.full_name ?? null }));
}

export async function fetchActiveTechnicians(): Promise<TechnicianOption[]> {
  const { data, error } = await supabase
    .from('technicians')
    .select('id, display_name, color, exclude_from_planning, profile:profiles(role)')
    .eq('is_active', true)
    .order('sort_order')
    .order('display_name');
  if (error) throw error;
  // Le comptable a une fiche pour badger, mais ne reçoit jamais d'OR ; la réception non plus, sauf si
  // la direction l'a mise au planning.
  return data
    .filter(
      (technician) =>
        technician.profile?.role !== 'accountant' &&
        !(technician.profile?.role === 'reception' && technician.exclude_from_planning),
    )
    .map(({ profile: _profile, exclude_from_planning: _excluded, ...technician }) => technician);
}

export async function searchClients(query: string): Promise<{ id: string; name: string }[]> {
  const term = query.trim();
  if (term.length < 2) return [];
  const pattern = term.replace(/[%_\\]/g, '');
  const key = normalizeKey(term);
  if (!pattern) return [];
  const clients = () =>
    supabase.from('clients').select('id, name').is('archived_at', null).order('name').limit(8);
  // Un nom court (« RTS ») se perd parmi les noms qui contiennent ces lettres : le nom exact et
  // les noms qui commencent par la saisie sont cherchés à part, sans la limite des 8 premiers.
  const results = await Promise.all([
    ...(key ? [clients().eq('name_key', key), clients().like('name_key', `${key}%`)] : []),
    clients().ilike('name', `%${pattern}%`),
  ]);
  const found = new Map<string, { id: string; name: string }>();
  for (const { data, error } of results) {
    if (error) throw error;
    for (const client of data) found.set(client.id, client);
  }
  return [...found.values()]
    .sort((a, b) => nameRank(a.name, term) - nameRank(b.name, term) || a.name.localeCompare(b.name, 'fr'))
    .slice(0, 8);
}

/** Client déjà en base sous ce nom (même normalisation que la base), ou null. */
export async function findClientByName(name: string): Promise<{ id: string; name: string } | null> {
  const key = normalizeKey(name);
  if (!key) return null;
  const { data, error } = await supabase.from('clients').select('id, name').eq('name_key', key).maybeSingle();
  if (error) throw error;
  return data;
}

export interface VehicleSuggestion {
  id: string;
  plate: string;
  vehicle_type: VehicleType;
  client_name: string | null;
}

/** Véhicules dont la plaque commence par la saisie (propositions du nouvel OR). */
export async function searchVehiclesByPlate(plate: string): Promise<VehicleSuggestion[]> {
  const key = normalizeKey(plate);
  if (key.length < 2) return [];
  const { data, error } = await supabase
    .from('vehicles')
    .select('id, plate, vehicle_type, client:clients(name)')
    .like('plate_key', `${key}%`)
    .order('plate')
    .limit(8);
  if (error) throw error;
  return data.map((vehicle) => ({
    id: vehicle.id,
    plate: vehicle.plate,
    vehicle_type: vehicle.vehicle_type,
    client_name: vehicle.client?.name ?? null,
  }));
}

export interface KnownVehicle {
  id: string;
  plate: string;
  vehicle_type: VehicleType;
  client_name: string | null;
  open_orders: { id: string; number: string; status: RepairOrderStatus }[];
}

/** Véhicule déjà connu pour cette plaque, avec ses OR non facturés (alerte de doublon). */
export async function findVehicleByPlate(plate: string): Promise<KnownVehicle | null> {
  const key = normalizeKey(plate);
  if (key.length < 4) return null;
  const { data, error } = await supabase
    .from('vehicles')
    .select('id, plate, vehicle_type, client:clients(name), repair_orders(id, number, status)')
    .eq('plate_key', key)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    id: data.id,
    plate: data.plate,
    vehicle_type: data.vehicle_type,
    client_name: data.client?.name ?? null,
    open_orders: data.repair_orders.filter((order) => order.status !== 'invoiced'),
  };
}

// ---------------------------------------------------------------- Écriture

export interface NewRepairOrderInput {
  plate: string;
  vehicle_type: VehicleType;
  client_name: string;
  requested_work: string;
  mileage: number | null;
  technician_id: string | null;
  planned_date: string | null;
  planned_start: string | null;
  planned_end: string | null;
  /** Dernier jour, si l'OR déborde sur un autre jour. */
  planned_end_date?: string | null;
  signature_file_id: string | null;
  /** Direction : fiche de contrôle complète exigée avant « Travaux terminés ». */
  inspection_required?: boolean;
  /** Forfaits du catalogue : lignes « forfait » de l'OR, prix montré au client qui signe. */
  package_ids?: string[];
  /** Identifiant de la saisie : renvoyée, elle retrouve l'OR déjà créé. */
  request_id?: string;
  technician_note?: string;
  /** Dépannage extérieur : lieu, trajet aller-retour et prix imposé. */
  roadside?: { address: string; km: number | null; minutes: number | null; price_ht: number | null };
  /** SAV : OR d'origine et responsable. */
  sav?: { origin_id: string; responsible_id: string | null };
  /** Vidange faite ailleurs, dite par le client. */
  oil_change?: { date: string; mileage: number | null };
  /** Entretien prévu par ce contrat. */
  maintenance_contract_id?: string;
}

export async function createRepairOrder(input: NewRepairOrderInput): Promise<Tables<'repair_orders'>> {
  const { data, error } = await supabase.rpc('create_repair_order', {
    p_plate: input.plate,
    p_vehicle_type: input.vehicle_type,
    p_client_name: input.client_name,
    p_requested_work: input.requested_work,
    p_mileage: input.mileage ?? undefined,
    p_technician_id: input.technician_id ?? undefined,
    p_planned_date: input.planned_date ?? undefined,
    p_planned_start: input.planned_start ?? undefined,
    p_planned_end: input.planned_end ?? undefined,
    p_planned_end_date: input.planned_end_date ?? undefined,
    p_signature_file_id: input.signature_file_id ?? undefined,
    p_inspection_required: input.inspection_required ?? false,
    ...(input.package_ids?.length ? { p_package_ids: input.package_ids } : {}),
    p_request_id: input.request_id,
    p_technician_note: input.technician_note || undefined,
    p_roadside: input.roadside,
    p_sav_origin_id: input.sav?.origin_id,
    p_sav_responsible_id: input.sav?.responsible_id ?? undefined,
    p_oil_change_on: input.oil_change?.date,
    p_oil_change_mileage: input.oil_change?.mileage ?? undefined,
    p_maintenance_contract_id: input.maintenance_contract_id,
  });
  if (error) throw error;
  return data;
}

export async function updateRepairOrder(id: string, patch: TablesUpdate<'repair_orders'>) {
  const { data, error } = await supabase.from('repair_orders').update(patch).eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Modification non autorisée');
}

/** OR d'origine d'un SAV : de quoi préremplir le nouvel OR. */
export async function fetchSavOrigin(id: string) {
  const { data, error } = await supabase
    .from('v_repair_orders_overview')
    .select('id, number, plate, vehicle_type, client_name, technician_id, technician_name')
    .eq('id', id)
    .maybeSingle();
  if (error) throw error;
  return data;
}

/** Marque l'OR comme SAV de l'OR d'origine (même véhicule), responsable au choix (sinon son technicien). */
export async function markRepairOrderSav(id: string, originId: string, responsibleId: string | null) {
  const { error } = await supabase.rpc('mark_repair_order_sav', {
    p_repair_order_id: id,
    p_origin_repair_order_id: originId,
    p_responsible_technician_id: responsibleId ?? undefined,
  });
  if (error) throw error;
}

/** Copie de l'OR (mêmes véhicule, client et tâches à faire, non assigné) ; renvoie son identifiant. */
export async function duplicateRepairOrder(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('duplicate_repair_order', { p_repair_order_id: id });
  if (error) throw error;
  return data;
}

export async function deleteRepairOrder(id: string) {
  const { data, error } = await supabase.from('repair_orders').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Suppression réservée à la direction');
}

/** Arrêt forcé du chrono par la direction (chrono resté actif sur un OR clôturé). */
export async function forceStopTimer(id: string) {
  const { error } = await supabase.rpc('stop_timer', { p_repair_order_id: id });
  if (error) throw error;
}
