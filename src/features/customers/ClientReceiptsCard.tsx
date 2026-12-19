import { useState } from 'react';
import { Link } from 'react-router';
import { Undo2, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CancelPaymentDialog } from '@/features/invoices/CancelPaymentDialog';
import { PAYMENT_METHODS } from '@/features/invoices/domain';
import type { ClientReceipt } from '@/features/invoices/receipts';
import { formatDate } from '@/features/repair-orders/constants';
import { formatEuro } from '@/lib/numbers';

/** Règlements reçus du client, comme sur le relevé de banque, avec les factures réglées par chacun. */
export function ClientReceiptsCard({
  receipts,
  canCancel,
  onCollect,
}: {
  receipts: ClientReceipt[];
  /** Annuler : direction seulement (règle de la base). */
  canCancel: boolean;
  /** Absent si rien n'est dû, ou pour qui consulte seulement. */
  onCollect: (() => void) | undefined;
}) {
  const [toCancel, setToCancel] = useState<ClientReceipt | null>(null);
  return (
    <section data-slot="card" className="card lg:col-span-3" aria-labelledby="client-receipts">
      <div className="card-h">
        <h2 className="h2" id="client-receipts">
          Règlements reçus
        </h2>
        <span className="cnt">{receipts.length}</span>
        {onCollect && (
          <Button variant="outline" size="sm" className="ml-auto" onClick={onCollect}>
            <Wallet /> Encaisser un règlement
          </Button>
        )}
      </div>
      {receipts.length === 0 ? (
        <p className="card-b hint">Aucun règlement.</p>
      ) : (
        <ul className="max-h-[420px] overflow-y-auto">
          {receipts.map((receipt) => (
            <li key={receipt.paymentId} className="li flex-wrap">
              <span className="c2 min-w-0 sm:w-56">
                <b>
                  {PAYMENT_METHODS[receipt.method]} du {formatDate(receipt.paid_on)}
                </b>
                {receipt.note && <span>{receipt.note}</span>}
              </span>
              <span className="row order-last w-full flex-wrap gap-2 sm:order-none sm:w-auto sm:flex-1">
                {receipt.parts.map((part) => (
                  <Link
                    key={part.invoiceId}
                    to={`/factures/${part.invoiceId}`}
                    className="tag num text-[12.5px] hover:underline"
                  >
                    {part.number} · {formatEuro(part.amount)}
                  </Link>
                ))}
              </span>
              <span className="row ml-auto shrink-0 gap-2">
                {receipt.cancelled && <span className="badge s-grey">Annulé</span>}
                <b className={receipt.cancelled ? 'num muted' : 'num'}>{formatEuro(receipt.amount)}</b>
                {canCancel && !receipt.cancelled && (
                  <button
                    type="button"
                    className="ibtn sm ghost text-destructive"
                    aria-label={`Annuler le règlement de ${formatEuro(receipt.amount)} du ${formatDate(receipt.paid_on)}`}
                    onClick={() => setToCancel(receipt)}
                  >
                    <Undo2 className="i s" />
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {toCancel && (
        <CancelPaymentDialog
          payment={{
            id: toCancel.paymentId,
            amount_ttc: toCancel.amount,
            method: toCancel.method,
            paid_on: toCancel.paid_on,
          }}
          parts={toCancel.parts}
          onClose={() => setToCancel(null)}
        />
      )}
    </section>
  );
}
