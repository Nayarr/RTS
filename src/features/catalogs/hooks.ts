import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  createMiscLine,
  deleteMiscLine,
  fetchConsumables,
  fetchMiscLines,
  fetchPackages,
  fetchPart,
  fetchPartFigures,
  fetchPartPurchases,
  fetchPartReferences,
  fetchParts,
  fetchPartStats,
  reorderMiscLines,
  updateMiscLine,
  type MiscLine,
  type MiscLineInput,
} from './api';

export const consumablesKey = ['consumables'] as const;
export const partsKey = ['parts'] as const;
/** Même clé que la liste des forfaits proposés dans les devis et factures. */
export const packagesKey = ['service-packages'] as const;
/** Sous la clé des réglages : le prix des fournitures vient de là, les enregistrer recharge la liste. */
export const miscLinesKey = ['settings', 'misc-lines'] as const;

export function useConsumables() {
  return useQuery({ queryKey: consumablesKey, queryFn: fetchConsumables });
}

export function usePackages() {
  return useQuery({ queryKey: [...packagesKey, 'catalog'], queryFn: fetchPackages });
}

export function usePartStats() {
  return useQuery({ queryKey: [...partsKey, 'stats'], queryFn: fetchPartStats });
}

/** Toutes les références des pièces (puces de la liste, recherche par référence). */
export function usePartReferences() {
  return useQuery({ queryKey: [...partsKey, 'references'], queryFn: fetchPartReferences });
}

/** Chiffres des achats de toutes les pièces (liste, fiche, devis). */
export function usePartFigures() {
  return useQuery({ queryKey: [...partsKey, 'figures'], queryFn: fetchPartFigures });
}

export function usePart(partId: string | null) {
  return useQuery({
    queryKey: [...partsKey, 'part', partId],
    queryFn: () => fetchPart(partId ?? ''),
    enabled: partId !== null,
  });
}

export function usePartPurchases(partId: string | null) {
  return useQuery({
    queryKey: [...partsKey, 'purchases', partId],
    queryFn: () => fetchPartPurchases(partId ?? ''),
    enabled: partId !== null,
  });
}

export function useParts(search: string) {
  const term = search.trim().toLowerCase();
  return useQuery({
    queryKey: [...partsKey, term],
    queryFn: () => fetchParts(term),
    placeholderData: keepPreviousData,
  });
}

const errorMessage = (error: unknown) =>
  error && typeof error === 'object' && 'message' in error && typeof error.message === 'string'
    ? error.message
    : 'Opération impossible';

/** Mutation d'un catalogue : notification puis rechargement des listes concernées. */
export function useCatalogMutation<TArgs, TData = unknown>(
  queryKey: readonly string[],
  mutationFn: (args: TArgs) => Promise<TData>,
  successMessage: string | ((data: TData, args: TArgs) => string),
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (data, args) => {
      toast.success(typeof successMessage === 'function' ? successMessage(data, args) : successMessage);
      return queryClient.invalidateQueries({ queryKey });
    },
    onError: (error) => {
      toast.error(errorMessage(error));
    },
  });
}

// ---------------------------------------------------------------- Lignes « Divers »

/** Toutes les lignes (Réglages). */
export function useMiscLines() {
  return useQuery({ queryKey: miscLinesKey, queryFn: fetchMiscLines });
}

const activeOnly = (lines: MiscLine[]) => lines.filter((line) => line.is_active);

/** Lignes proposées par le bouton « Divers » d'un devis ou d'une facture. */
export function useActiveMiscLines() {
  return useQuery({ queryKey: miscLinesKey, queryFn: fetchMiscLines, select: activeOnly });
}

export const useCreateMiscLine = () =>
  useCatalogMutation(miscLinesKey, (input: MiscLineInput) => createMiscLine(input), 'Ligne ajoutée');

export const useUpdateMiscLine = () =>
  useCatalogMutation(
    miscLinesKey,
    ({ id, ...patch }: { id: string } & Partial<MiscLineInput & { is_active: boolean }>) =>
      updateMiscLine(id, patch),
    'Ligne enregistrée',
  );

export const useDeleteMiscLine = () =>
  useCatalogMutation(miscLinesKey, (id: string) => deleteMiscLine(id), 'Ligne supprimée');

export const useReorderMiscLines = () =>
  useCatalogMutation(miscLinesKey, (lineIds: string[]) => reorderMiscLines(lineIds), 'Ordre enregistré');
