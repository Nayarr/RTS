import { normalizeKey, type VehicleType } from '@/features/repair-orders/constants';
import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';

/** État d'un véhicule sous contrat (champs d'état absents pour un contrat terminé). */
export interface ContractVehicle {
  vehicle_id: string;
  plate: string;
  vehicle_type: VehicleType;
  last_service_at?: string | null;
  km_since_service?: number | null;
  appointment_planned?: boolean;
  service_due?: boolean;
}

type ContractRow = Tables<'v_contracts_overview'>;
type Guaranteed = 'id' | 'client_id' | 'client_name' | 'service_description' | 'starts_on' | 'is_active';
export type Contract = Omit<ContractRow, Guaranteed | 'vehicles'> & {
  [K in Guaranteed]: NonNullable<ContractRow[K]>;
} & { vehicles: ContractVehicle[] };

export async function fetchContracts(): Promise<Contract[]> {
  const { data, error } = await supabase
    .from('v_contracts_overview')
    .select('*')
    .order('is_active', { ascending: false })
    .order('client_name');
  if (error) throw error;
  return data as unknown as Contract[];
}

export interface ContractInput {
  client_name: string;
  service_description: string;
  plates: string[];
  frequency_months: number | null;
  frequency_km: number | null;
  monthly_price_ht: number | null;
  starts_on: string;
}

/** Véhicules déjà en base au nom d'un autre client que celui du contrat. */
export async function fetchOtherOwners(clientName: string, plates: string[]) {
  const { data, error } = await supabase
    .from('vehicles')
    .select('plate, client:clients(name)')
    .in('plate_key', plates.map(normalizeKey));
  if (error) throw error;
  return data.flatMap(({ plate, client }) =>
    client && normalizeKey(client.name) !== normalizeKey(clientName) ? [{ plate, owner: client.name }] : [],
  );
}

/** Contrats en cours d'un véhicule, avec l'entretien à faire ou non. */
export async function fetchVehicleContracts(vehicleId: string) {
  const { data, error } = await supabase
    .from('maintenance_contract_vehicles')
    .select('contract:maintenance_contracts!inner(id, service_description, is_active)')
    .eq('vehicle_id', vehicleId)
    .eq('contract.is_active', true);
  if (error) throw error;
  if (!data.length) return [];
  const status = await supabase
    .from('v_contract_vehicle_status')
    .select('contract_id, service_due')
    .eq('vehicle_id', vehicleId);
  if (status.error) throw status.error;
  return data.map(({ contract }) => ({
    id: contract.id,
    service_description: contract.service_description,
    service_due: status.data.some((row) => row.contract_id === contract.id && row.service_due),
  }));
}

export async function saveContract(id: string | null, input: ContractInput, requestId?: string) {
  const { error } = await supabase.rpc('save_maintenance_contract', {
    p_client_name: input.client_name,
    p_service_description: input.service_description,
    p_plates: input.plates,
    p_frequency_months: input.frequency_months ?? undefined,
    p_frequency_km: input.frequency_km ?? undefined,
    p_monthly_price_ht: input.monthly_price_ht ?? undefined,
    p_starts_on: input.starts_on,
    p_id: id ?? undefined,
    p_request_id: requestId,
  });
  if (error) throw error;
}

/** « Mettre fin au contrat » (il reste consultable). */
export async function endContract(id: string, endedOn: string) {
  const { data, error } = await supabase
    .from('maintenance_contracts')
    .update({ is_active: false, ended_on: endedOn })
    .eq('id', id)
    .select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Modification non autorisée');
}

/** « Facturer le mois » : brouillon de facture ; renvoie son identifiant. */
export async function buildContractInvoice(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('build_contract_invoice_draft', { p_contract_id: id });
  if (error) throw error;
  return data;
}
