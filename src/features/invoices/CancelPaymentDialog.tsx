import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Label } from '@/components/ui/label';
import { formatDate } from '@/features/repair-orders/constants';
import { formatEuro } from '@/lib/numbers';
import { cancelPayment, type PaymentMethod } from './api';
import { PAYMENT_METHODS } from './domain';
import { useInvoiceMutation } from './hooks';
import { receiptAmount, type ReceiptPart } from './receipts';

/**
 * Annulation d'un paiement (direction). S'il fait partie d'un règlement réparti sur plusieurs
 * factures, c'est tout le règlement qui est annulé : la fenêtre dit quelles factures sont touchées.
 */
export function CancelPaymentDialog({
  payment,
  parts,
  onClose,
}: {
  payment: { id: string; amount_ttc: number; method: PaymentMethod; paid_on: string };
  /** Parts du règlement (vide ou seule : paiement d'une seule facture). */
  parts: ReceiptPart[];
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');
  const shared = parts.length > 1;
  const cancel = useInvoiceMutation(
    async (paymentId: string) => {
      try {
        await cancelPayment(paymentId, reason.trim() || null);
      } finally {
        // Fermée dès la réponse de la base, sans attendre le rechargement de la page
        onClose();
      }
    },
    shared ? 'Règlement annulé' : 'Paiement annulé',
  );
  const method = PAYMENT_METHODS[payment.method];
  const paidOn = formatDate(payment.paid_on);

  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={
        shared ? `Annuler le règlement de ${formatEuro(receiptAmount(parts))} ?` : 'Annuler ce paiement ?'
      }
      description={
        shared ? (
          <>
            <b>
              {method} du {paidOn}, réparti sur {parts.length} factures
            </b>
            <br />
            Leur reste dû remonte :{' '}
            {parts.map((part) => `${part.number} de ${formatEuro(part.amount)}`).join(', ')}. Le règlement
            reste visible dans l’historique, avec son annulation datée du jour.
          </>
        ) : (
          <>
            <b>
              {formatEuro(payment.amount_ttc)} · {method} · payé le {paidOn}
            </b>
            <br />
            Une annulation de {formatEuro(-payment.amount_ttc)} est enregistrée à la date du jour et le reste
            dû augmente d’autant. Le paiement d’origine reste visible : la loi interdit d’effacer un
            encaissement. En cas d’erreur, enregistre ensuite le bon paiement.
          </>
        )
      }
      confirmLabel={shared ? 'Annuler le règlement' : 'Annuler le paiement'}
      cancelLabel={shared ? 'Garder le règlement' : 'Garder le paiement'}
      destructive
      pending={cancel.isPending}
      onConfirm={() => cancel.mutate(payment.id)}
    >
      <div className="space-y-2">
        <Label htmlFor="payment-cancel-reason">Motif (facultatif)</Label>
        <textarea
          id="payment-cancel-reason"
          rows={2}
          maxLength={500}
          className="inp"
          placeholder="Ex : erreur de montant, mauvais mode de règlement…"
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}
