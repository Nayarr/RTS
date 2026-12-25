import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { errorMessage } from '@/lib/error-message';
import { fetchParkingContract, fetchParkingContracts } from './api';

export const parkingKey = ['parking-contracts'] as const;

export const useParkingContracts = () => useQuery({ queryKey: parkingKey, queryFn: fetchParkingContracts });

export const useParkingContract = (id: string) =>
  useQuery({
    queryKey: [...parkingKey, id],
    queryFn: () => fetchParkingContract(id),
    enabled: Boolean(id),
  });

/** Écriture sur un contrat : message, erreur affichée, contrats et factures rechargés. */
export function useParkingMutation<T, R = unknown>(fn: (value: T) => Promise<R>, success?: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async () => {
      if (success) toast.success(success);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: parkingKey }),
        queryClient.invalidateQueries({ queryKey: ['invoices'] }),
      ]);
    },
    onError: (error) => toast.error(errorMessage(error, 'Contrat non enregistré')),
  });
}
