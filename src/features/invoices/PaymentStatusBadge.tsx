import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import type { InvoiceOverview } from './api';
import { PAYMENT_STATUS_META } from './domain';

/** Facture sortie de tous les indicateurs par la direction (jamais montré au client). */
export function OutOfStatsBadge({ invoice }: { invoice: Pick<InvoiceOverview, 'stats_excluded'> }) {
  if (!invoice.stats_excluded) return null;
  return (
    <span className="badge s-grey whitespace-nowrap" title="Ne compte pas dans les statistiques">
      Hors stats
    </span>
  );
}

/** Brouillon, ou état d'encaissement d'une facture émise. */
export function InvoiceStatusBadge({
  invoice,
  className,
}: {
  invoice: Pick<InvoiceOverview, 'status' | 'payment_status'>;
  className?: string;
}) {
  const meta =
    invoice.status === 'draft' || !invoice.payment_status
      ? { label: 'Brouillon', color: '#6B7280' }
      : PAYMENT_STATUS_META[invoice.payment_status];
  return (
    <span className={cn('badge', className)} style={{ '--c': meta.color } as CSSProperties}>
      {meta.label}
    </span>
  );
}
