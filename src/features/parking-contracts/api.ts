import type { SignatureRequest } from '@/features/signature/api';
import type { TermsArticle } from '@/features/rentals/rental-terms';
import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

type Enums = Database['public']['Enums'];

/** Places au même prix : nombre × prix HT par place et par mois. */
export interface ParkingLine {
  label: string;
  quantity: number;
  unit_price: number;
}

/** Contrat de location de parking (vue v_parking_contracts_overview). */
export interface ParkingContract {
  id: string;
  number: string;
  client_id: string;
  client_name: string;
  client_kind: Enums['client_kind'];
  client_email: string | null;
  client_phone: string | null;
  client_address: string | null;
  client_siret: string | null;
  start_date: string;
  /** null : mois par mois, tacite reconduction. */
  duration_months: number | null;
  site_address: string;
  vehicles: string | null;
  deposit: number;
  revision: number;
  effective_on: string;
  /** Dernier jour après un arrêt demandé. */
  end_on: string | null;
  end_reason: string | null;
  withdrawn_at: string | null;
  /** Dernier jour connu (arrêt ou fin de la durée fixée). */
  end_date: string | null;
  status: 'upcoming' | 'active' | 'ended';
  lines: ParkingLine[];
  places: number;
  monthly_ht: number;
  next_invoice_on: string | null;
  renewals: number;
  /** Factures en brouillon à valider. */
  drafts: number;
  signed_at: string | null;
  signer_name: string | null;
  signature_file_id: string | null;
  created_at: string;
}

/** Contenu du contrat, tel que le client le lit et le signe. */
export interface ParkingDocumentData {
  number: string;
  revision: number;
  effective_on: string;
  created_at: string;
  issued_by: string | null;
  lessor: {
    legal_name: string;
    legal_form: string | null;
    share_capital: string | null;
    address_line: string;
    postal_code: string;
    city: string;
    siret: string | null;
    rcs: string | null;
    vat_number: string | null;
    email: string | null;
    phone: string | null;
  };
  tenant: {
    name: string;
    kind: Enums['client_kind'];
    contact_name: string | null;
    address: string | null;
    siret: string | null;
    country: string | null;
    foreign_id: string | null;
    vat_number: string | null;
    email: string | null;
    phone: string | null;
  };
  site_address: string;
  vehicles: string | null;
  lines: ParkingLine[];
  vat_rate: number;
  start_date: string;
  duration_months: number | null;
  fixed_end: string | null;
  deposit: number;
  terms: TermsArticle[];
  signed_at: string | null;
  signer_name: string | null;
  /** État du jour (hors du document signé). */
  live: {
    signed_fingerprint: string | null;
    end_on: string | null;
    stopped: boolean;
    withdrawn_at: string | null;
    ended: boolean;
    /** Particulier : dernier jour pour se rétracter en ligne. */
    withdraw_until: string | null;
    can_terminate: boolean;
  };
}

export async function fetchParkingContracts(): Promise<ParkingContract[]> {
  const { data, error } = await supabase
    .from('v_parking_contracts_overview')
    .select('*')
    .order('number', { ascending: false })
    .limit(1000);
  if (error) throw error;
  return data as unknown as ParkingContract[];
}

export interface ParkingInvoice {
  id: string;
  number: string | null;
  status: Enums['invoice_status'];
  parking_period_start: string;
  total_ht: number;
  payment_status: 'paid' | 'pending' | 'partial' | 'overdue' | null;
}

export interface ParkingContractDetail {
  contract: ParkingContract;
  invoices: ParkingInvoice[];
}

export async function fetchParkingContract(id: string): Promise<ParkingContractDetail | null> {
  const [contract, invoices] = await Promise.all([
    supabase.from('v_parking_contracts_overview').select('*').eq('id', id).maybeSingle(),
    supabase
      .from('invoices')
      .select('id, number, status, parking_period_start, total_ht, invoice_lines(net_ht)')
      .eq('parking_contract_id', id)
      .order('parking_period_start', { ascending: false }),
  ]);
  if (contract.error) throw contract.error;
  if (invoices.error) throw invoices.error;
  if (!contract.data) return null;
  const issued = invoices.data.filter((invoice) => invoice.status === 'issued').map((invoice) => invoice.id);
  const balances = issued.length
    ? await supabase.from('v_invoice_balances').select('invoice_id, payment_status').in('invoice_id', issued)
    : { data: [], error: null };
  if (balances.error) throw balances.error;
  const paid = new Map(balances.data.map((row) => [row.invoice_id, row.payment_status]));
  return {
    contract: contract.data as unknown as ParkingContract,
    invoices: invoices.data.map(({ invoice_lines: lines, ...invoice }) => ({
      ...invoice,
      parking_period_start: invoice.parking_period_start ?? '',
      // Brouillon : total calculé depuis ses lignes (figé seulement à l'émission)
      total_ht: invoice.total_ht ?? lines.reduce((sum, line) => sum + (line.net_ht ?? 0), 0),
      payment_status: (paid.get(invoice.id) ?? null) as ParkingInvoice['payment_status'],
    })),
  };
}

export interface NewParkingContract {
  client_id: string;
  start_date: string;
  duration_months: number | null;
  site_address: string;
  vehicles: string;
  deposit: number;
  lines: ParkingLine[];
  terms: TermsArticle[];
}

export async function createParkingContract(input: NewParkingContract): Promise<string> {
  const { data, error } = await supabase.rpc('create_parking_contract', {
    p_client_id: input.client_id,
    p_start_date: input.start_date,
    // null : mois par mois (les types générés ne connaissent pas les arguments nuls)
    p_duration_months: input.duration_months as number,
    p_site_address: input.site_address,
    p_vehicles: input.vehicles,
    p_deposit: input.deposit,
    p_lines: input.lines.map((line) => ({ ...line })),
    p_terms: input.terms.map((article) => ({ ...article })),
  });
  if (error) throw error;
  return data;
}

export async function updateParkingContract(
  id: string,
  input: { vehicles: string; lines: ParkingLine[]; terms: TermsArticle[] },
) {
  const { error } = await supabase.rpc('update_parking_contract', {
    p_id: id,
    p_vehicles: input.vehicles,
    p_lines: input.lines.map((line) => ({ ...line })),
    p_terms: input.terms.map((article) => ({ ...article })),
  });
  if (error) throw error;
}

/** Arrêt au jour choisi (compris) ; null : annule l'arrêt prévu. */
export async function stopParkingContract(id: string, endOn: string | null, reason = '') {
  const { error } = await supabase.rpc('stop_parking_contract', {
    p_id: id,
    p_end_on: endOn as string,
    p_reason: reason,
  });
  if (error) throw error;
}

export async function fetchParkingDocument(id: string): Promise<ParkingDocumentData> {
  const { data, error } = await supabase.rpc('parking_contract_document', { p_id: id });
  if (error) throw error;
  return data as unknown as ParkingDocumentData;
}

export async function requestParkingSignature(id: string): Promise<SignatureRequest> {
  const { data, error } = await supabase.rpc('request_parking_signature', { p_id: id });
  if (error) throw error;
  return data as unknown as SignatureRequest;
}

export async function fetchParkingSignatureRequest(id: string): Promise<SignatureRequest | null> {
  const { data, error } = await supabase.rpc('parking_signature_request', { p_id: id });
  if (error) throw error;
  return data as unknown as SignatureRequest | null;
}

/** Lien de consultation permanent du contrat (créé au premier envoi). */
export async function shareParkingContract(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('share_parking_contract', { p_id: id });
  if (error) throw error;
  return data;
}

export interface EndReceipt {
  kind: 'withdraw' | 'terminate';
  number: string;
  end_on: string;
  received_at: string;
}

/** Page du client (particulier, sans compte) : renoncer au contrat ou le résilier. */
export async function endParkingContractOnline(
  token: string,
  kind: EndReceipt['kind'],
  name: string,
  email: string,
): Promise<EndReceipt> {
  const { data, error } = await supabase.rpc('public_end_parking_contract', {
    p_token: token,
    p_kind: kind,
    p_name: name,
    p_email: email,
  });
  if (error) throw error;
  return data as unknown as EndReceipt;
}
