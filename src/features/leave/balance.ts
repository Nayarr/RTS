import { useQuery } from '@tanstack/react-query';
import { supabase } from '@/lib/supabase';
import type { Database } from '@/types/database';
import { leaveKey } from './hooks';

type Nullable<T, K extends keyof T> = Omit<T, K> & { [P in K]: T[P] | null };
type BalanceRow = Database['public']['Functions']['leave_balances']['Returns'][number];
/** Ligne de l'historique ; les colonnes propres à un type de ligne sont vides pour les autres. */
export type LedgerRow = Nullable<
  Database['public']['Functions']['leave_balance_ledger']['Returns'][number],
  'balance' | 'leave_id' | 'ends_on' | 'start_time' | 'end_time' | 'comment' | 'author' | 'created_at'
>;

/** Solde de congés d'un employé : au jour, posés à venir, restant après les congés validés. */
export interface LeaveBalance extends Nullable<
  BalanceRow,
  'reference_on' | 'reference_balance' | 'accrued' | 'taken' | 'upcoming' | 'balance'
> {
  display_name: string;
  /** Solde après les congés payés validés à venir (vide sans solde saisi). */
  remaining: number | null;
}

/** Soldes de toutes les fiches actives aujourd'hui, dans l'ordre de l'équipe. */
export async function fetchLeaveBalances(): Promise<LeaveBalance[]> {
  const [balances, technicians] = await Promise.all([
    supabase.rpc('leave_balances'),
    supabase
      .from('technicians')
      .select('id, display_name')
      .eq('is_active', true)
      .order('sort_order')
      .order('display_name'),
  ]);
  if (balances.error) throw balances.error;
  if (technicians.error) throw technicians.error;
  const byId = new Map(balances.data.map((row) => [row.technician_id, row]));
  return technicians.data.flatMap((technician) => {
    const row = byId.get(technician.id);
    if (!row) return [];
    const balance: number | null = row.balance ?? null;
    return [
      {
        ...row,
        balance,
        display_name: technician.display_name,
        remaining: balance === null ? null : balance - (row.upcoming ?? 0),
      },
    ];
  });
}

/** Historique du solde d'un employé, le plus récent d'abord. */
export async function fetchLeaveLedger(technicianId: string): Promise<LedgerRow[]> {
  const { data, error } = await supabase.rpc('leave_balance_ledger', { p_technician_id: technicianId });
  if (error) throw error;
  return data;
}

/** Solde saisi à la main par la direction (solde de départ ou correction). */
export async function setLeaveBalance(input: {
  technician_id: string;
  balance: number;
  effective_on: string;
  comment: string;
}) {
  const { error } = await supabase.rpc('set_leave_balance', {
    p_technician_id: input.technician_id,
    p_balance: input.balance,
    p_effective_on: input.effective_on,
    p_comment: input.comment,
  });
  if (error) throw error;
}

export const leaveBalancesKey = [...leaveKey, 'balances'] as const;

export function useLeaveBalances() {
  return useQuery({ queryKey: leaveBalancesKey, queryFn: fetchLeaveBalances });
}

export function useLeaveLedger(technicianId: string) {
  return useQuery({
    queryKey: [...leaveBalancesKey, 'ledger', technicianId],
    queryFn: () => fetchLeaveLedger(technicianId),
  });
}

/** « 7,75 j » ; « - » sans solde. */
export function formatDays(days: number | null, sign = false): string {
  if (days === null) return '-';
  const text = Math.abs(days).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
  const prefix = days < 0 ? '-' : sign && days > 0 ? '+' : '';
  return `${prefix}${text} j`;
}

export const LEDGER_LABELS: Record<string, string> = {
  balance: 'Solde saisi',
  rate: 'Acquisition modifiée',
  accrual: 'Congés acquis du mois',
  leave: 'Congé payé',
};
