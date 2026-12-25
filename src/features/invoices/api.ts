import { billingCopies, emailContacts } from '@/features/documents/client-contact';
import { accountChoice, type AccountChoice } from '@/lib/account-type';
import { fetchAllRows } from '@/lib/all-rows';
import { supabase } from '@/lib/supabase';
import type { ReceiptPart } from './receipts';
import type { Database, Enums, Tables, TablesInsert, TablesUpdate } from '@/types/database';

export type PaymentMethod = Enums<'payment_method'>;
export type VehicleType = Enums<'vehicle_type'>;
export type InvoiceLine = Tables<'invoice_lines'>;
/** Paiement avec la personne qui l'a enregistré (horodatage : created_at). */
export type Payment = Tables<'payments'> & { recorder: { full_name: string } | null };
/** Ligne de l'historique des règlements : paiement saisi, annulé ou (avant novembre 2026) supprimé. */
export type PaymentEvent = Tables<'payment_events'> & { actor: { full_name: string } | null };
export type DueDateChange = Pick<
  Tables<'invoice_due_date_changes'>,
  'id' | 'old_date' | 'new_date' | 'changed_at'
> & {
  changer: { full_name: string } | null;
};
/** Type de compte du client : comptant ou prélèvement. */
export type AccountType = AccountChoice;
export type CreditNote = Tables<'credit_notes'>;
export type PaymentStatus = 'paid' | 'pending' | 'partial' | 'overdue';

type OverviewRow = Tables<'v_invoices_overview'>;
type Guaranteed =
  | 'id'
  | 'status'
  | 'client_id'
  | 'created_at'
  | 'total_ht'
  | 'total_vat'
  | 'total_ttc'
  | 'repair_order_ids'
  | 'repair_order_numbers'
  | 'reminders_count';

/** Facture (brouillon ou émise) avec totaux, reste dû et OR concernés. */
export type InvoiceOverview = Omit<OverviewRow, Guaranteed | 'payment_status'> & {
  [K in Guaranteed]: NonNullable<OverviewRow[K]>;
} & { payment_status: PaymentStatus | null };

export interface ClientBilling {
  name: string;
  billing_address: string | null;
  siret: string | null;
  email: string | null;
  /** Client étranger : pays (code ISO) et n° d'entreprise à la place du SIRET. */
  country?: string;
  foreign_id?: string | null;
}

export interface InvoiceDetail {
  invoice: InvoiceOverview;
  lines: InvoiceLine[];
  payments: Payment[];
  /** Règlements répartis sur plusieurs factures : toutes leurs parts, par règlement. */
  receiptParts: Record<string, ReceiptPart[]>;
  /** Paiements saisis, annulés ou supprimés, du plus ancien au plus récent. */
  paymentEvents: PaymentEvent[];
  creditNotes: CreditNote[];
  /** Échéances déplacées après l'émission, de la plus ancienne à la plus récente. */
  dueDateChanges: DueDateChange[];
  accountType: AccountType;
  /** Fiche client actuelle (brouillon : coordonnées reprises à l'émission). */
  client: ClientBilling;
  vehicleType: VehicleType;
  laborRate: number;
  clientDiscount: number;
  /** Relance automatique du lundi : coupée sur la facture ou sur la fiche du client. */
  autoReminders: { invoiceOff: boolean; clientOff: boolean };
}

export type CreditNoteOverview = CreditNote & {
  invoice_number: string | null;
  client_name: string | null;
  vehicle_label: string | null;
};

// ---------------------------------------------------------------- Lecture

export async function fetchInvoices(): Promise<InvoiceOverview[]> {
  const rows = await fetchAllRows(
    (from, to) =>
      supabase
        .from('v_invoices_overview')
        .select('*')
        .order('created_at', { ascending: false })
        .order('id')
        .range(from, to),
    5000,
  );
  return rows as InvoiceOverview[];
}

export async function fetchRepairOrderInvoices(repairOrderId: string): Promise<InvoiceOverview[]> {
  const { data, error } = await supabase
    .from('v_invoices_overview')
    .select('*')
    .contains('repair_order_ids', [repairOrderId])
    .order('created_at');
  if (error) throw error;
  return data as InvoiceOverview[];
}

/** Toutes les parts des règlements dont viennent ces paiements (virement qui a réglé plusieurs factures). */
async function fetchReceiptParts(payments: Pick<Payment, 'receipt_id'>[]) {
  const parts: Record<string, ReceiptPart[]> = {};
  const ids = [...new Set(payments.flatMap((payment) => payment.receipt_id ?? []))];
  if (ids.length === 0) return parts;
  const { data, error } = await supabase
    .from('payments')
    .select('receipt_id, amount_ttc, invoice:invoices!inner(id, number)')
    .in('receipt_id', ids)
    .is('reverses_payment_id', null);
  if (error) throw error;
  for (const { receipt_id, amount_ttc, invoice } of data) {
    if (!receipt_id) continue;
    (parts[receipt_id] ??= []).push({
      invoiceId: invoice.id,
      number: invoice.number ?? '',
      amount: amount_ttc,
    });
  }
  for (const list of Object.values(parts)) {
    list.sort((a, b) => a.number.localeCompare(b.number, 'fr', { numeric: true }));
  }
  return parts;
}

export async function fetchInvoice(id: string): Promise<InvoiceDetail | null> {
  const [invoice, lines, payments, paymentEvents, creditNotes, dueDates, reminders] = await Promise.all([
    supabase.from('v_invoices_overview').select('*').eq('id', id).maybeSingle(),
    supabase.from('invoice_lines').select('*').eq('invoice_id', id).order('position'),
    supabase
      .from('payments')
      .select('*, recorder:profiles!payments_recorded_by_fkey(full_name)')
      .eq('invoice_id', id)
      .order('paid_on')
      .order('created_at'),
    supabase
      .from('payment_events')
      .select('*, actor:profiles!payment_events_actor_id_fkey(full_name)')
      .eq('invoice_id', id)
      .order('happened_at'),
    supabase.from('credit_notes').select('*').eq('invoice_id', id).order('issued_at'),
    supabase
      .from('invoice_due_date_changes')
      .select(
        'id, old_date, new_date, changed_at, changer:profiles!invoice_due_date_changes_changed_by_fkey(full_name)',
      )
      .eq('invoice_id', id)
      .order('changed_at'),
    supabase.from('invoices').select('no_auto_reminders').eq('id', id).maybeSingle(),
  ]);
  for (const result of [invoice, lines, payments, paymentEvents, creditNotes, dueDates, reminders])
    if (result.error) throw result.error;
  if (!invoice.data) return null;
  const overview = invoice.data as InvoiceOverview;
  const receiptParts = await fetchReceiptParts(payments.data ?? []);

  const [client, order] = await Promise.all([
    supabase
      .from('clients')
      .select(
        'name, billing_address, siret, country, foreign_id, email, discount_percent, account_type, direct_debit_day, no_auto_reminders',
      )
      .eq('id', overview.client_id)
      .single(),
    overview.repair_order_ids[0]
      ? supabase.from('repair_orders').select('vehicle_type').eq('id', overview.repair_order_ids[0]).single()
      : Promise.resolve({ data: { vehicle_type: 'pl' as const }, error: null }),
  ]);
  if (client.error) throw client.error;
  if (order.error) throw order.error;
  const rate = await supabase.rpc('labor_rate_for', {
    p_client_id: overview.client_id,
    p_vehicle_type: order.data.vehicle_type,
  });
  if (rate.error) throw rate.error;

  const { discount_percent, account_type, direct_debit_day, no_auto_reminders, ...billing } = client.data;
  return {
    invoice: overview,
    lines: lines.data ?? [],
    payments: payments.data ?? [],
    receiptParts,
    paymentEvents: paymentEvents.data ?? [],
    creditNotes: creditNotes.data ?? [],
    dueDateChanges: dueDates.data ?? [],
    accountType: accountChoice({ account_type, direct_debit_day }),
    client: billing,
    vehicleType: order.data.vehicle_type,
    laborRate: rate.data,
    clientDiscount: discount_percent ?? 0,
    autoReminders: {
      invoiceOff: reminders.data?.no_auto_reminders ?? false,
      clientOff: no_auto_reminders,
    },
  };
}

export async function fetchCreditNotes(): Promise<CreditNoteOverview[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('credit_notes')
      .select('*, invoice:invoices(number, client_name, vehicle_label)')
      .order('issued_at', { ascending: false })
      .order('id')
      .range(from, to),
  );
  return rows.map(({ invoice, ...note }) => ({
    ...note,
    invoice_number: invoice.number,
    client_name: invoice.client_name,
    vehicle_label: invoice.vehicle_label,
  }));
}

export interface BillableOrder {
  id: string;
  number: string;
  plate: string;
  status: Enums<'repair_order_status'>;
  client_id: string;
  client_name: string;
}

/** OR non facturés (facture groupée : même client). */
export async function fetchBillableOrders(): Promise<BillableOrder[]> {
  const rows = await fetchAllRows((from, to) =>
    supabase
      .from('v_repair_orders_overview')
      .select('id, number, plate, status, client_id, client_name')
      .neq('status', 'invoiced')
      .not('client_id', 'is', null)
      .order('number')
      .order('id')
      .range(from, to),
  );
  return rows as BillableOrder[];
}

// ---------------------------------------------------------------- Brouillon

/** Brouillon pré-rempli depuis un ou plusieurs OR du même client (repris s'il existe déjà). */
export async function buildInvoiceDraft(repairOrderIds: string[]): Promise<string> {
  const { data, error } = await supabase.rpc('build_invoice_draft', { p_repair_order_ids: repairOrderIds });
  if (error) throw error;
  return data;
}

/**
 * Brouillon sans OR ni véhicule (direction seule, contrôlé par la base) ; renvoie son identifiant.
 * Client choisi dans la liste, ou son nom : fiche retrouvée, sinon créée.
 * `requestId` : un double envoi de la même saisie renvoie le même brouillon.
 */
export async function createFreeInvoice(
  client: { id: string } | { name: string },
  requestId?: string,
): Promise<string> {
  const { data, error } = await supabase.rpc('create_free_invoice', {
    ...('id' in client ? { p_client_id: client.id } : { p_client_name: client.name }),
    ...(requestId && { p_request_id: requestId }),
  });
  if (error) throw error;
  return data;
}

/** Copie de la facture en brouillon, rattachée aux mêmes OR ; renvoie son identifiant. */
export async function duplicateInvoice(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('duplicate_invoice', { p_invoice_id: id });
  if (error) throw error;
  return data;
}

export async function deleteInvoiceDraft(id: string) {
  const { data, error } = await supabase.from('invoices').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Suppression impossible');
}

/** Repart des OR : le brouillon est remplacé par un nouveau, construit avec leurs données actuelles. */
export async function rebuildInvoiceDraft(id: string, repairOrderIds: string[]): Promise<string> {
  const { data, error } = await supabase.rpc('rebuild_invoice_draft', {
    p_invoice_id: id,
    p_repair_order_ids: repairOrderIds,
  });
  if (error) throw error;
  return data;
}

/** Direction : sort la facture de tous les indicateurs, ou l'y remet. */
export async function setInvoiceStatsExcluded(id: string, excluded: boolean, reason: string | null) {
  const { error } = await supabase.rpc('set_invoice_stats_excluded', {
    p_invoice_id: id,
    p_excluded: excluded,
    p_reason: reason ?? undefined,
  });
  if (error) throw error;
}

/** Dernière fois que la facture est sortie des statistiques ou y a été remise. */
export async function fetchStatsChange(id: string) {
  const { data, error } = await supabase
    .from('invoice_stats_changes')
    .select('reason, changed_at, changer:profiles!invoice_stats_changes_changed_by_fkey(full_name)')
    .eq('invoice_id', id)
    .order('changed_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) throw error;
  return data;
}

export async function updateInvoiceDraft(id: string, patch: TablesUpdate<'invoices'>) {
  const { data, error } = await supabase.from('invoices').update(patch).eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Modification impossible');
}

export type NewInvoiceLine = Omit<TablesInsert<'invoice_lines'>, 'invoice_id'>;

export async function addInvoiceLine(invoiceId: string, line: NewInvoiceLine) {
  const { error } = await supabase.from('invoice_lines').insert({ ...line, invoice_id: invoiceId });
  if (error) throw error;
}

export async function updateInvoiceLine(id: string, patch: TablesUpdate<'invoice_lines'>) {
  const { data, error } = await supabase.from('invoice_lines').update(patch).eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Modification impossible');
}

/** Nouvel ordre des lignes d'une facture en brouillon, après un glisser-déposer. */
export async function reorderInvoiceLines(invoiceId: string, lineIds: string[]) {
  const { error } = await supabase.rpc('reorder_invoice_lines', {
    p_invoice_id: invoiceId,
    p_line_ids: lineIds,
  });
  if (error) throw error;
}

export async function deleteInvoiceLine(id: string) {
  const { data, error } = await supabase.from('invoice_lines').delete().eq('id', id).select('id');
  if (error) throw error;
  if (!data.length) throw new Error('Suppression impossible');
}

/** Ligne du devis accepté absente du brouillon. */
export type MissingQuoteLine = Omit<
  Database['public']['Functions']['invoice_missing_quote_lines']['Returns'][number],
  'quote_number' | 'reason'
> & {
  quote_number: string | null;
  /** Retirée de l'OR par le technicien, absente de la facture, ou devis dont l'OR n'est pas créé. */
  reason: 'removed' | 'missing' | 'no_order';
};

export async function fetchMissingQuoteLines(invoiceId: string): Promise<MissingQuoteLine[]> {
  const { data, error } = await supabase.rpc('invoice_missing_quote_lines', { p_invoice_id: invoiceId });
  if (error) throw error;
  return data as MissingQuoteLine[];
}

/** Ajoute ces lignes au brouillon, aux conditions du devis ; renvoie leur nombre. */
export async function addMissingQuoteLines(invoiceId: string, quoteLineIds: string[]): Promise<number> {
  const { data, error } = await supabase.rpc('add_missing_quote_lines', {
    p_invoice_id: invoiceId,
    p_quote_line_ids: quoteLineIds,
  });
  if (error) throw error;
  return data;
}

/** Pièce du brouillon pas encore « Reçue » sur son OR : elle empêche l'émission. */
export type PendingPart = Database['public']['Functions']['invoice_pending_parts']['Returns'][number];

export async function fetchPendingParts(invoiceId: string): Promise<PendingPart[]> {
  const { data, error } = await supabase.rpc('invoice_pending_parts', { p_invoice_id: invoiceId });
  if (error) throw error;
  return data;
}

/** Coordonnées de facturation gardées sur la fiche client (reprises à l'émission). */
export async function updateClientBilling(
  clientId: string,
  billing: Partial<Pick<ClientBilling, 'billing_address' | 'siret' | 'foreign_id' | 'email'>>,
) {
  const { error } = await supabase.from('clients').update(billing).eq('id', clientId);
  if (error) throw error;
}

/** Émission définitive : numéro, instantané client, totaux figés, OR « Facturé ». */
export async function issueInvoice(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('issue_invoice', { p_invoice_id: id });
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------- Encaissements et avoirs

export interface PaymentInput {
  amount_ttc: number;
  method: PaymentMethod;
  paid_on: string;
  note: string | null;
}

export async function addPayment(invoiceId: string, input: PaymentInput) {
  const { error } = await supabase.from('payments').insert({ ...input, invoice_id: invoiceId });
  if (error) throw error;
}

/** Règlement reçu du client, réparti sur ses factures : tout est enregistré, ou rien. */
export async function recordClientReceipt(
  clientId: string,
  input: {
    amount: number;
    method: PaymentMethod;
    paid_on: string;
    note: string | null;
    parts: { invoice_id: string; amount: number }[];
  },
) {
  const { error } = await supabase.rpc('record_client_receipt', {
    p_client_id: clientId,
    p_amount: input.amount,
    p_method: input.method,
    p_parts: input.parts,
    p_paid_on: input.paid_on,
    ...(input.note && { p_note: input.note }),
  });
  if (error) throw error;
}

/**
 * Annule un paiement (direction seule) : écriture inverse datée du jour, le paiement d'origine reste
 * (inaltérabilité exigée par la loi anti-fraude à la TVA). Le solde se recalcule.
 * Part d'un règlement réparti sur plusieurs factures : la base annule toutes ses parts.
 */
export async function cancelPayment(paymentId: string, reason: string | null) {
  const { error } = await supabase.rpc('cancel_payment', {
    p_payment_id: paymentId,
    ...(reason && { p_reason: reason }),
  });
  if (error) throw error;
}

/** Déplace l'échéance de la facture (même émise : le changement est gardé). */
/** Relance automatique du lundi pour cette facture (coupée en cas de litige ou d'accord de paiement). */
export async function setInvoiceAutoReminders(invoiceId: string, enabled: boolean) {
  const { error } = await supabase.rpc('set_invoice_auto_reminders', {
    p_invoice_id: invoiceId,
    p_enabled: enabled,
  });
  if (error) throw error;
}

export async function setInvoiceDueDate(invoiceId: string, dueDate: string) {
  const { error } = await supabase.rpc('set_invoice_due_date', {
    p_invoice_id: invoiceId,
    p_due_date: dueDate,
  });
  if (error) throw error;
}

export interface CreditNoteInput {
  amount_ht: number;
  vat_rate: number;
  reason: string | null;
  /** Avoir de toute la facture : les pneus vendus reviennent en stock. */
  restock_tires?: boolean;
}

/** Pneus sortis du stock par la facture (nombre). */
export async function fetchSoldTires(invoiceId: string): Promise<number> {
  const { data, error } = await supabase
    .from('tire_movements')
    .select('quantity')
    .eq('invoice_id', invoiceId)
    .eq('reason', 'sale');
  if (error) throw error;
  return data.reduce((sum, movement) => sum - movement.quantity, 0);
}

/** Avoir numéroté par la base ; renvoyé pour son PDF. */
export async function addCreditNote(invoiceId: string, input: CreditNoteInput): Promise<CreditNote> {
  const { data, error } = await supabase
    .from('credit_notes')
    // Le numéro (AV1, AV2…) est attribué par la base à l'insertion.
    .insert({ ...input, invoice_id: invoiceId, number: '' })
    .select('*')
    .single();
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------- Envoi et relances

/** Lien de consultation en ligne d'une facture émise. Renvoie le jeton. */
export async function shareInvoice(id: string): Promise<string> {
  const { data, error } = await supabase.rpc('share_invoice', { p_invoice_id: id });
  if (error) throw error;
  return data;
}

/** Relance tracée (date, auteur, historique des OR). */
export async function recordInvoiceReminder(id: string) {
  const { error } = await supabase.rpc('record_invoice_reminder', { p_invoice_id: id });
  if (error) throw error;
}

/** E-mails des clients (relance groupée des retards). */
export async function fetchClientEmails(clientIds: string[]): Promise<Record<string, string | null>> {
  if (clientIds.length === 0) return {};
  const { data, error } = await supabase.from('clients').select('id, email').in('id', clientIds);
  if (error) throw error;
  return Object.fromEntries(data.map((client) => [client.id, client.email]));
}

/** Contacts « en copie des factures et relances » de chaque client (fiche client). */
export async function fetchClientBillingCopies(clientIds: string[]): Promise<Record<string, string[]>> {
  if (clientIds.length === 0) return {};
  const { data, error } = await supabase
    .from('clients')
    .select('id, email, other_emails')
    .in('id', clientIds);
  if (error) throw error;
  return Object.fromEntries(
    data.map((client) => [
      client.id,
      billingCopies({ email: client.email, others: emailContacts(client.other_emails) }),
    ]),
  );
}

/** Temps badgé par les techniciens sur ces OR (sessions terminées et en cours), en secondes. */
export async function fetchBadgedSeconds(repairOrderIds: string[]): Promise<number> {
  if (repairOrderIds.length === 0) return 0;
  const { data, error } = await supabase
    .from('v_repair_order_time')
    .select('worked_seconds')
    .in('repair_order_id', repairOrderIds);
  if (error) throw error;
  return (data ?? []).reduce((sum, row) => sum + (row.worked_seconds ?? 0), 0);
}

// ---------------------------------------------------------------- Mise en service

/**
 * Début de la mise en service (horodatage ISO), ou null sans date réglée. Les factures émises avant
 * (essais), leurs avoirs et leurs paiements sortent des statistiques et des exports.
 */
export async function fetchGoLiveAt(): Promise<string | null> {
  const { data, error } = await supabase.rpc('go_live_at');
  if (error) throw error;
  return data && !String(data).includes('infinity') ? new Date(data).toISOString() : null;
}

/** Facture émise avant la mise en service (essai). */
export const isBeforeGoLive = (issuedAt: string | null | undefined, goLiveAt: string | null | undefined) =>
  Boolean(issuedAt && goLiveAt && new Date(issuedAt) < new Date(goLiveAt));

/** Facture émise avant la date de mise en service des Réglages (jour de Paris). */
export function issuedBeforeGoLive(issuedAt: string | null | undefined, goLiveOn: string | null | undefined) {
  if (!issuedAt || !goLiveOn) return false;
  const issuedDay = new Date(issuedAt).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  return issuedDay < goLiveOn;
}
