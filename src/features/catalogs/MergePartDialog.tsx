import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import { fetchPurchaseCounts, mergeParts, type PartReference } from './api';
import { partsKey, useCatalogMutation } from './hooks';
import { hasOemReference, pieceMatches, referenceLabel, type PieceRow } from './part-groups';
import { PartRefChips } from './PartRefChips';

interface MergePartDialogProps {
  source: PieceRow;
  pieces: PieceRow[];
  onClose: () => void;
  /** Après la fusion (la fiche source disparaît). */
  onMerged?: (keptId: string) => void;
}

const plural = (count: number, word: string) => `${count} ${word}${count > 1 ? 's' : ''}`;

/** Pièce dans la liste de choix : « Courroie 8PK1795 · Const. 7420861245 ». */
const pieceLabel = (piece: PieceRow) =>
  [piece.part.designation, ...piece.references.slice(0, 2).map(referenceLabel)].join(' · ');

/** Fusion de deux fiches (direction) : références et achats passent sur la pièce gardée. */
export function MergePartDialog({ source, pieces, onClose, onMerged }: MergePartDialogProps) {
  const [search, setSearch] = useState('');
  const [kept, setKept] = useState<PieceRow | null>(null);
  const counts = useQuery({
    queryKey: [...partsKey, 'purchase-counts', source.part.id, kept?.part.id],
    queryFn: () => fetchPurchaseCounts([source.part.id, ...(kept ? [kept.part.id] : [])]),
  });
  const sourceCount = counts.data?.[source.part.id] ?? 0;

  const choices = useMemo(
    () =>
      search.trim()
        ? pieces
            .filter((piece) => piece.part.id !== source.part.id && pieceMatches(piece, search))
            .slice(0, 6)
        : [],
    [pieces, search, source.part.id],
  );

  const merged = useMemo(() => {
    if (!kept) return null;
    const keys = new Set(
      [...source.references, ...kept.references].map(
        (reference: PartReference) => `${reference.kind}|${reference.ref_key}|${reference.brand_key ?? ''}`,
      ),
    );
    return { references: keys.size, purchases: sourceCount + (counts.data?.[kept.part.id] ?? 0) };
  }, [kept, source.references, sourceCount, counts.data]);

  const merge = useCatalogMutation(
    partsKey,
    (keptId: string) => mergeParts(source.part.id, keptId),
    `${source.part.designation} fusionnée`,
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Fusionner « {source.part.designation} »</DialogTitle>
          <DialogDescription className="sr-only">
            Les références et les achats passent sur la pièce gardée.
          </DialogDescription>
        </DialogHeader>

        <div className="card col gap-1.5 p-3">
          <span className="row flex-wrap gap-1.5">
            <b className="font-medium">{source.part.designation}</b>
            {!hasOemReference(source.references) && (
              <span className="badge s-warn">Sans réf. constructeur</span>
            )}
          </span>
          <span className="muted text-sm">
            {[
              ...source.references.filter((reference) => reference.kind === 'brand').map(referenceLabel),
              plural(sourceCount, 'achat'),
            ].join(' · ')}
          </span>
        </div>
        <span className="muted text-sm">↓ passe sur</span>

        <div className="field">
          <Label htmlFor="merge-kept">Pièce gardée</Label>
          <Input
            id="merge-kept"
            autoComplete="off"
            placeholder="Réf. constructeur, réf. de marque ou désignation…"
            value={kept ? pieceLabel(kept) : search}
            onChange={(event) => {
              setKept(null);
              setSearch(event.target.value);
            }}
          />
          {!kept && choices.length > 0 && (
            <ul className="card mt-1 divide-y" aria-label="Pièces proposées">
              {choices.map((piece) => (
                <li key={piece.part.id}>
                  <button
                    type="button"
                    className={cn('col w-full cursor-pointer gap-1 px-3 py-2 text-left hover:bg-head')}
                    onClick={() => setKept(piece)}
                  >
                    <span className="font-medium">{piece.part.designation}</span>
                    <PartRefChips references={piece.references} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {kept && merged && (
          <p className="card p-3 text-sm">
            Après la fusion : {plural(merged.references, 'référence')}, {plural(merged.purchases, 'achat')}.
            La fiche « {source.part.designation} » disparaît, les lignes d’OR, de devis et de facture pointent
            vers la pièce gardée.
          </p>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button
            disabled={!kept || merge.isPending}
            onClick={() =>
              kept &&
              merge.mutate(kept.part.id, {
                onSuccess: () => {
                  onMerged?.(kept.part.id);
                  onClose();
                },
              })
            }
          >
            {merge.isPending ? 'Fusion…' : 'Fusionner'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
