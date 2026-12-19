import { useState } from 'react';
import { FormField } from '@/components/FormField';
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
import { formatDate } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import { recordClientReceipt } from './api';
import { PAYMENT_METHOD_CHOICES, PAYMENT_METHODS, type PaymentChoice } from './domain';
import { useInvoiceMutation } from './hooks';
import {
  allocateReceipt,
  summarizeReceipt,
  toggleInvoice,
  type PayableInvoice,
  type ReceiptParts,
} from './receipts';

/** Règlement reçu du client, au montant du relevé de banque, réparti sur une ou plusieurs factures. */
export function ReceiptDialog({
  clientId,
  clientName,
  invoices,
  defaultMethod,
  onClose,
}: {
  clientId: string;
  clientName: string;
  /** Factures à régler, la plus ancienne d'abord. */
  invoices: PayableInvoice[];
  defaultMethod: PaymentChoice;
  onClose: () => void;
}) {
  const today = todayIso();
  const [amount, setAmount] = useState('');
  const [paidOn, setPaidOn] = useState(today);
  const [method, setMethod] = useState<PaymentChoice>(defaultMethod);
  const [note, setNote] = useState('');
  const [parts, setParts] = useState<ReceiptParts>({});
  // La répartition suit le montant reçu (sur les factures cochées à la main s'il y en a),
  // jusqu'à ce qu'un montant de facture soit saisi
  const [touched, setTouched] = useState<'no' | 'checked' | 'amounts'>('no');
  const summary = summarizeReceipt(amount, parts, invoices);
  const dateError = !paidOn ? 'Indique la date' : paidOn > today ? 'Pas dans le futur' : undefined;
  const due = invoices.reduce((sum, invoice) => sum + invoice.balance_due, 0);

  const save = useInvoiceMutation(async (ready: { invoice_id: string; amount: number }[]) => {
    await recordClientReceipt(clientId, {
      amount: summary.received,
      method,
      paid_on: paidOn,
      note: note.trim() || null,
      parts: ready,
    });
    onClose();
  }, 'Règlement enregistré');
  const ready = dateError || save.isPending ? null : summary.ready;

  const changeAmount = (value: string) => {
    setAmount(value);
    if (touched !== 'amounts') {
      setParts(allocateReceipt(value, invoices, touched === 'checked' ? parts : undefined));
    }
  };
  const toggle = (invoice: PayableInvoice) => {
    const next = toggleInvoice(amount, parts, invoice);
    setParts(next);
    // Tout décoché : retour à la répartition automatique
    if (Object.keys(next).length === 0) setTouched('no');
    else if (touched === 'no') setTouched('checked');
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[680px]">
        <DialogHeader>
          <DialogTitle>Encaisser un règlement</DialogTitle>
          <DialogDescription>
            {clientName} · reste dû : <strong>{formatEuro(due)}</strong> sur {invoices.length} facture
            {invoices.length > 1 ? 's' : ''}
          </DialogDescription>
        </DialogHeader>
        <form
          id="receipt-form"
          noValidate
          className="min-w-0 space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (ready) save.mutate(ready);
          }}
        >
          <div className="grid grid-cols-2 gap-3">
            <FormField
              id="receipt-amount"
              label="Montant reçu (€)"
              inputMode="decimal"
              autoComplete="off"
              value={amount}
              error={summary.amountError ?? undefined}
              onChange={(event) => changeAmount(event.target.value)}
            />
            <FormField
              id="receipt-date"
              label="Date"
              type="date"
              max={today}
              value={paidOn}
              error={dateError}
              onChange={(event) => setPaidOn(event.target.value)}
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="field">
              <Label htmlFor="receipt-method">Mode</Label>
              <select
                id="receipt-method"
                className="inp"
                value={method}
                onChange={(event) => setMethod(event.target.value as PaymentChoice)}
              >
                {PAYMENT_METHOD_CHOICES.map((value) => (
                  <option key={value} value={value}>
                    {PAYMENT_METHODS[value]}
                  </option>
                ))}
              </select>
            </div>
            <FormField
              id="receipt-note"
              label="Référence (facultatif)"
              placeholder="N° de chèque, référence du virement…"
              maxLength={200}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div role="group" aria-labelledby="receipt-invoices" className="col min-w-0 gap-2">
            <div className="row between flex-wrap gap-x-2">
              <span id="receipt-invoices" className="text-[13px] font-semibold">
                Factures réglées
              </span>
              <span className="hint max-sm:hidden">Les plus anciennes d’abord, montants modifiables</span>
            </div>
            <ul className="rounded-[10px] border">
              {invoices.map((invoice) => {
                const value = parts[invoice.id];
                const error = summary.partErrors[invoice.id];
                return (
                  <li
                    key={invoice.id}
                    className="row min-h-[53px] gap-3 border-t px-3.5 py-2 first:border-t-0"
                  >
                    <label className="row min-w-0 flex-1 cursor-pointer gap-3">
                      <input
                        type="checkbox"
                        className="size-4 shrink-0"
                        checked={value !== undefined}
                        onChange={() => toggle(invoice)}
                      />
                      <span className="flex min-w-0 flex-1 flex-col sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                        <span className="c2 min-w-0">
                          <b>{invoice.number}</b>
                          <span>Échéance {formatDate(invoice.due_date)}</span>
                        </span>
                        <span className="hint num">Reste dû {formatEuro(invoice.balance_due)}</span>
                      </span>
                    </label>
                    <div className="w-[104px] shrink-0 sm:w-32">
                      {value !== undefined && (
                        <Input
                          aria-label={`Montant réglé sur ${invoice.number}`}
                          aria-invalid={error ? true : undefined}
                          aria-describedby={error ? `receipt-error-${invoice.id}` : undefined}
                          inputMode="decimal"
                          autoComplete="off"
                          placeholder="0"
                          className="num text-right"
                          value={value}
                          onChange={(event) => {
                            setTouched('amounts');
                            setParts({ ...parts, [invoice.id]: event.target.value });
                          }}
                        />
                      )}
                      {error && (
                        <p id={`receipt-error-${invoice.id}`} className="err">
                          {error}
                        </p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
          <dl className="g3 gap-2 rounded-[10px] border px-3.5 py-3">
            <div className="col gap-0.5">
              <dt className="hint">Reçu</dt>
              <dd className="num b">{formatEuro(summary.received)}</dd>
            </div>
            <div className="col gap-0.5">
              <dt className="hint">Réparti</dt>
              <dd className="num b up">{formatEuro(summary.given)}</dd>
            </div>
            <div className="col gap-0.5">
              <dt className="hint">
                <span className="max-sm:hidden">Reste à répartir</span>
                <span className="sm:hidden">À répartir</span>
              </dt>
              <dd className={cn('num b', summary.left !== 0 && 'down')}>{formatEuro(summary.left)}</dd>
            </div>
          </dl>
          <p role="status" className={cn('hint', summary.problem && 'text-destructive!')}>
            {summary.problem ?? summary.outcome ?? 'Saisis le montant tel qu’il apparaît à la banque.'}
          </p>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="receipt-form" disabled={!ready}>
            Enregistrer le règlement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
