import { cn } from '@/lib/utils';
import type { PartReference } from './api';
import { hasOemReference, referenceLabel } from './part-groups';

interface PartRefChipsProps {
  references: PartReference[];
  className?: string;
  /** Sans référence constructeur : badge jaune (à compléter ou à fusionner). */
  showMissingOem?: boolean;
}

/** Références d'une pièce : constructeur en bleu, marques en gris, badge jaune sans réf. constructeur. */
export function PartRefChips({ references, className, showMissingOem = true }: PartRefChipsProps) {
  const sorted = [...references].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'oem' ? -1 : 1));
  return (
    <span className={cn('flex flex-wrap gap-1.5', className)}>
      {showMissingOem && !hasOemReference(references) && (
        <span className="badge s-warn">Sans réf. constructeur</span>
      )}
      {sorted.map((reference) => (
        <span key={reference.id} className={cn('badge num', reference.kind === 'oem' ? 's-blue' : 's-grey')}>
          {referenceLabel(reference)}
        </span>
      ))}
    </span>
  );
}
