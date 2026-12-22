import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { todayIso } from '@/features/repair-orders/schemas';
import { fetchLeavePeople, fetchLeaveRequests, fetchMyLeaveRequests, fetchUnexcusedAbsences } from './api';
import { fetchLeaveBalances, fetchLeaveLedger } from './balance';

export const leaveKey = ['leave-requests'] as const;

export function useLeaveRequests() {
  return useQuery({ queryKey: leaveKey, queryFn: fetchLeaveRequests, refetchOnWindowFocus: true });
}

/** Congés de la personne connectée (rechargés avec les congés après chaque demande). */
export function useMyLeaveRequests() {
  return useQuery({
    queryKey: [...leaveKey, 'mine'],
    queryFn: fetchMyLeaveRequests,
    refetchOnWindowFocus: true,
  });
}

/** Absences non justifiées (jours travaillés sans badgeage ni absence), rechargées avec les congés. */
export function useUnexcusedAbsences() {
  const today = todayIso();
  return useQuery({
    queryKey: [...leaveKey, 'unexcused', today],
    queryFn: () => fetchUnexcusedAbsences(today),
    refetchOnWindowFocus: true,
  });
}

/** Personnes qui peuvent recevoir une absence : toutes les fiches actives. */
export function useLeavePeople() {
  return useQuery({ queryKey: ['leave-people'], queryFn: fetchLeavePeople, staleTime: 5 * 60_000 });
}

/** Soldes de congés (rechargés avec les congés après chaque saisie). */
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

const errorMessage = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message
    : 'Opération impossible';

/** Mutation des congés : notification, puis rechargement des congés, du planning et des pointages. */
export function useLeaveMutation<TArgs>(
  mutationFn: (args: TArgs) => Promise<unknown>,
  successMessage: string,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: async () => {
      toast.success(successMessage);
      await Promise.all(
        [leaveKey, ['planning'], ['attendance']].map((queryKey) =>
          queryClient.invalidateQueries({ queryKey }),
        ),
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
}
