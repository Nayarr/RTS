import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import type { QuoteStatus } from './api';
import { quoteDisplayStatus, quoteStatusMeta } from './domain';

/** Statut du devis ; abandonné : « Abandonné », quel que soit son statut d'avant ; accepté avec son OR déjà créé : « Transformé en OR ». */
export function QuoteStatusBadge({
  status,
  orderCreated,
  abandonedAt,
  className,
}: {
  status: QuoteStatus;
  orderCreated?: boolean | null;
  /** Obligatoire : un devis abandonné garde son statut, l'oublier l'afficherait « Accepté ». */
  abandonedAt: string | null;
  className?: string;
}) {
  const meta = quoteStatusMeta(
    quoteDisplayStatus({ status, order_created: orderCreated, abandoned_at: abandonedAt }),
  );
  return (
    <span className={cn('badge', className)} style={{ '--c': meta.color } as CSSProperties}>
      {meta.label}
    </span>
  );
}
