import { Link } from 'react-router';
import { FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import type { RepairOrderOverview } from '@/features/repair-orders/api';
import { isQuoteAbandoned } from './domain';
import { useQuoteState, useRepairOrderQuotes } from './hooks';
import { OriginQuoteButton } from './OriginQuoteButton';
import { QuoteStatusBadge } from './QuoteStatusBadge';
import { PrepareQuoteButton } from './RepairOrderQuotesCard';

/**
 * Devis dans l'encadré de l'immatriculation de la fiche OR : « Devis D… » et son état quand l'OR vient
 * d'un devis ou en a déjà un (le plus récent), sinon « Préparer le devis » tant que l'OR n'est pas facturé.
 */
export function OrderQuoteAction({ order, editable }: { order: RepairOrderOverview; editable: boolean }) {
  const quotes = useRepairOrderQuotes(order.id);
  const origin = useQuoteState(order.origin_quote_id);

  if (order.origin_quote_id) {
    return (
      <span className="row wrap gap-2.5">
        <OriginQuoteButton quoteId={order.origin_quote_id} />
        {origin.data && (
          <QuoteStatusBadge
            status={origin.data.status}
            orderCreated={origin.data.order_created}
            abandonedAt={origin.data.abandoned_at}
          />
        )}
      </span>
    );
  }
  if (quotes.isPending) return null;
  const latest = quotes.data?.filter((quote) => !isQuoteAbandoned(quote)).at(-1);
  if (latest) {
    return (
      <span className="row wrap gap-2.5">
        <Button variant="outline" asChild>
          <Link to={`/devis/${latest.id}`}>
            <FileText /> {latest.number ? `Devis ${latest.number}` : 'Devis en préparation'}
          </Link>
        </Button>
        <QuoteStatusBadge
          status={latest.status}
          orderCreated={latest.order_created}
          abandonedAt={latest.abandoned_at}
        />
      </span>
    );
  }
  return editable ? <PrepareQuoteButton order={order} /> : null;
}
