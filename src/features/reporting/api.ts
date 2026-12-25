import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';

export type PeriodStatistics = Database['public']['Functions']['period_statistics']['Returns'][number];

/** Du premier jour (inclus) au dernier (exclu), jours de Paris. */
interface StatisticsRange {
  from: string;
  to: string;
}

/**
 * Chiffre d'affaires HT de la période, par jour ou par mois (lignes à 0 comprises), dans l'ordre.
 * total_ht = labor + parts + parking + rental + vehicle_sale - credit_notes.
 */
export async function fetchPeriodStatistics(
  { from, to }: StatisticsRange,
  step: 'day' | 'month',
): Promise<PeriodStatistics[]> {
  const { data, error } = await supabase.rpc('period_statistics', { p_from: from, p_to: to, p_step: step });
  if (error) throw error;
  return data;
}

type LaborRevenueRow = Database['public']['Functions']['period_labor_revenue']['Returns'][number];

/** CA d'un taux horaire : catégorie de base, ou vide pour un type ajouté dans les Réglages. */
export type LaborRevenue = Omit<LaborRevenueRow, 'category'> & {
  category: LaborRevenueRow['category'] | null;
};

/** CA HT de la main d'œuvre par taux horaire (PL, VUL… puis types ajoutés) sur la période. */
export async function fetchLaborRevenue({ from, to }: StatisticsRange): Promise<LaborRevenue[]> {
  const { data, error } = await supabase.rpc('period_labor_revenue', { p_from: from, p_to: to });
  if (error) throw error;
  return data;
}

type PeriodDocumentRow = Database['public']['Functions']['period_documents']['Returns'][number];

/** Facture ou avoir de la période ; client absent possible (les types générés ne le disent pas). */
export type PeriodDocument = Omit<PeriodDocumentRow, 'client_name'> & { client_name: string | null };

export async function fetchPeriodDocuments({ from, to }: StatisticsRange): Promise<PeriodDocument[]> {
  const { data, error } = await supabase.rpc('period_documents', { p_from: from, p_to: to });
  if (error) throw error;
  return data;
}

export interface ClientOverdue {
  client_id: string;
  client_name: string;
  invoice_count: number;
  amount: number;
  max_days_late: number;
}

export interface ClientPaymentHabit {
  client_id: string;
  client_name: string;
  invoice_count: number;
  average_delay_days: number;
}

export interface TreasuryOverview {
  collected_this_month: number;
  due_within_30_days: number;
  overdue: number;
  weeks: { starts_on: string; amount: number }[];
  overdue_by_client: ClientOverdue[];
  payment_habits: ClientPaymentHabit[];
}

/** Trésorerie calculée par la base (montants TTC). */
export async function fetchTreasury(): Promise<TreasuryOverview> {
  const { data, error } = await supabase.rpc('treasury_overview');
  if (error) throw error;
  return data as unknown as TreasuryOverview;
}

type Nullable<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };

/** Client absent possible (OR sans client), véhicule aussi (facture libre) ; les types générés ne le disent pas. */
export type ProfitabilityRow = Nullable<
  Database['public']['Functions']['profitability_report']['Returns'][number],
  'client_id' | 'vehicle_id'
>;

/** Présence, précision et délai absents sans pointage ni OR facturé sur la période. */
export type TechnicianPerformanceRow = Nullable<
  Omit<Database['public']['Functions']['technician_performance']['Returns'][number], 'excluded_hours'>,
  'color' | 'presence_hours' | 'estimate_deviation_percent' | 'average_lead_days'
> & {
  /** Heures badgées sur des OR dont la facture est hors statistiques (pas dans worked_hours). */
  excluded_hours?: number;
};

export interface DateRange {
  from: string | null;
  to: string | null;
}

/** Rentabilité par client et véhicule (OR facturés sur la période), et factures sans véhicule du client. */
export async function fetchProfitability({ from, to }: DateRange): Promise<ProfitabilityRow[]> {
  const { data, error } = await supabase.rpc('profitability_report', {
    p_from: from ?? undefined,
    p_to: to ?? undefined,
  });
  if (error) throw error;
  return data;
}

/** Chiffres des techniciens actifs sur la période. */
export async function fetchTechnicianPerformance({
  from,
  to,
}: DateRange): Promise<TechnicianPerformanceRow[]> {
  const { data, error } = await supabase.rpc('technician_performance', {
    p_from: from ?? undefined,
    p_to: to ?? undefined,
  });
  if (error) throw error;
  return data;
}

/** Salaire d'un technicien sur la période (absent s'il n'a pas de salaire saisi). */
export type TechnicianSalary = Nullable<
  Database['public']['Functions']['technician_salaries']['Returns'][number],
  'counted_from'
>;

export async function fetchTechnicianSalaries({ from, to }: DateRange): Promise<TechnicianSalary[]> {
  const { data, error } = await supabase.rpc('technician_salaries', {
    p_from: from ?? undefined,
    p_to: to ?? undefined,
  });
  if (error) throw error;
  return data;
}

/** labor + parts + parking + rental + vehicle_sale - credit_notes = revenue_ht. */
export interface MonthlyReportFigures {
  revenue_ht: number;
  labor_ht: number;
  parts_ht: number;
  parts_margin_ht: number;
  parking_ht: number;
  rental_ht: number;
  vehicle_sale_ht: number;
  credit_notes_ht: number;
  invoice_count: number;
  collected_ttc: number;
  outstanding_ttc: number;
  overdue_ttc: number;
  repair_orders_opened: number;
  quotes_accepted: number;
}

export interface MonthlyReport {
  month: string;
  figures: MonthlyReportFigures;
  overdue_invoices: {
    invoice_id: string;
    number: string;
    client_name: string;
    issued_at: string;
    balance_due: number;
  }[];
  deadlines: {
    plate: string;
    client_name: string | null;
    kind: 'ct' | 'tailgate';
    due_date: string;
    days_left: number;
  }[];
}

/** Chiffres clés du mois, factures en retard et échéances proches (month : un jour du mois). */
export async function fetchMonthlyReport(month: string): Promise<MonthlyReport> {
  const { data, error } = await supabase.rpc('monthly_report', { p_month: month });
  if (error) throw error;
  return data as unknown as MonthlyReport;
}
