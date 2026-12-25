import { useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  CalendarClock,
  FileDown,
  FileMinus,
  Info,
  Lock,
  RotateCcw,
  Send,
  Trash2,
  Undo2,
  Wallet,
} from 'lucide-react';
import { PageHeader } from '@/app/PageHeader';
import { parisDay } from '@/lib/paris-day';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { PdfPreviewDialog } from '@/components/PdfPreviewDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { OilChangeSuggestion } from '@/features/repair-orders/OilChangeSuggestion';
import { SavButton } from '@/features/repair-orders/sav';
import { AddLineButtons } from '@/features/documents/AddLineButtons';
import { LineColumns, LineRow, TotalsList, type LinePatch } from '@/features/documents/LineRow';
import type { PartLinePatch } from '@/features/catalogs/schemas';
import { PartFicheDialog } from '@/features/documents/PartFicheDialog';
import { SortableLines, type LineDrag } from '@/features/documents/SortableLines';
import { computeTotals, nextPositionOf, offeredTotal, type VehicleType } from '@/features/documents/lines';
import { formatDate } from '@/features/repair-orders/constants';
import { useSettings } from '@/features/settings/hooks';
import { formatEuro } from '@/lib/numbers';
import {
  addCreditNote,
  addInvoiceLine,
  addPayment,
  deleteInvoiceDraft,
  deleteInvoiceLine,
  fetchSoldTires,
  issueInvoice,
  rebuildInvoiceDraft,
  setInvoiceAutoReminders,
  setInvoiceDueDate,
  updateInvoiceDraft,
  reorderInvoiceLines,
  updateInvoiceLine,
  type CreditNoteInput,
  type InvoiceDetail,
  type InvoiceLine,
  type NewInvoiceLine,
  type Payment,
  type PaymentInput,
  issuedBeforeGoLive,
} from './api';
import { ClientBillingCard } from './ClientBillingCard';
import { InvoiceClientMessagesCard } from './InvoiceClientMessagesCard';
import { CancelPaymentDialog } from './CancelPaymentDialog';
import { CreditNoteDialog, DueDateDialog, IssueDialog, PaymentDialog } from './dialogs';
import {
  ACCOUNT_TYPES,
  cancelledLabel,
  creditSuggestion,
  defaultPaymentMethod,
  deletedLabel,
  issueBlockers,
  issueWarnings,
  overpaidAmount,
  PAYMENT_METHODS,
  recordedLabel,
} from './domain';
import {
  invoicesKey,
  useBadgedSeconds,
  useInvoice,
  useInvoiceMutation,
  useInvoicePdf,
  useMissingQuoteLines,
  usePendingParts,
} from './hooks';
import { MissingQuoteLines } from './MissingQuoteLines';
import { PendingParts } from './PendingParts';
import { unbilledTimeWarning } from './unbilled-time';
import { InvoiceStatusBadge, OutOfStatsBadge } from './PaymentStatusBadge';
import { receiptAmount } from './receipts';
import { ShareInvoiceButtons } from './ShareInvoiceButtons';
import { InvoiceEmployeesCard } from './InvoiceEmployeesCard';
import { InvoiceStatsCard } from './InvoiceStatsCard';
import { InvoiceVatCard } from './InvoiceVatCard';
import { InvoiceRemindersCard } from './InvoiceRemindersCard';
import { OfficeLink } from '@/features/auth/OfficeLink';
import { useProfile } from '@/features/auth/useProfile';
import { DuplicateButton } from '@/components/DuplicateButton';
import { duplicateInvoice } from './api';

type Dialog = 'issue' | 'payment' | 'credit' | 'due_date' | 'rebuild' | 'delete' | null;

/** Historique des règlements : titre et mention de chaque type d'événement. */
const PAYMENT_EVENTS = {
  recorded: { title: 'Règlement enregistré', stamp: recordedLabel },
  cancelled: { title: 'Règlement annulé', stamp: cancelledLabel },
  // Suppressions d'avant l'annulation par écriture inverse (novembre 2026)
  deleted: { title: 'Règlement supprimé', stamp: deletedLabel },
};

function InvoiceLineItem({
  line,
  vehicleType,
  locked,
  drag,
}: {
  line: InvoiceLine;
  vehicleType: VehicleType;
  locked: boolean;
  drag?: LineDrag;
}) {
  const update = useInvoiceMutation((patch: LinePatch) => updateInvoiceLine(line.id, patch), null);
  const remove = useInvoiceMutation(() => deleteInvoiceLine(line.id), 'Ligne supprimée');
  const savePart = useInvoiceMutation((patch: PartLinePatch) => updateInvoiceLine(line.id, patch), null);
  const [fiche, setFiche] = useState(false);
  return (
    <>
      {fiche && (
        <PartFicheDialog
          line={line}
          onSave={(patch) => savePart.mutateAsync(patch)}
          onClose={() => setFiche(false)}
        />
      )}
      <LineRow
        onEditPart={() => setFiche(true)}
        // Heures facturées (heure entamée), comme la quantité de la ligne
        line={{ ...line, hours: line.quantity }}
        vehicleType={vehicleType}
        locked={locked}
        onSave={(patch) => update.mutate(patch)}
        onDelete={() => remove.mutate(undefined)}
        deleting={remove.isPending}
        {...(drag && { drag })}
      />
    </>
  );
}

function DraftActions({
  detail,
  onDialog,
  pdf,
}: {
  detail: InvoiceDetail;
  onDialog: (d: Dialog) => void;
  pdf: ReturnType<typeof useInvoicePdf>;
}) {
  const hasLines = detail.lines.some((line) => line.line_type !== 'text');
  const orderIds = detail.invoice.repair_order_ids;
  const badged = useBadgedSeconds(orderIds, true);
  const unbilled = badged.data === undefined ? null : unbilledTimeWarning(badged.data, detail.lines);
  return (
    <section data-slot="card" className="card" aria-labelledby="invoice-actions">
      <div className="card-h">
        <h2 className="h2" id="invoice-actions">
          Actions
        </h2>
      </div>
      <div className="card-b col gap-2">
        {unbilled && (
          <p className="alert s-warn px-3 py-2" role="status" aria-label="Temps passé mais non facturé">
            {unbilled}
          </p>
        )}
        <Button className="w-full" disabled={!hasLines} onClick={() => onDialog('issue')}>
          <Send /> Émettre la facture
        </Button>
        <Button
          variant="outline"
          className="w-full"
          disabled={!hasLines || pdf.invoicePdf.isPending}
          onClick={() => pdf.invoicePdf.mutate({ detail, proforma: true })}
        >
          <FileDown /> Aperçu pro forma
        </Button>
        {detail.invoice.repair_order_ids.length > 0 && (
          <Button variant="outline" className="w-full" onClick={() => onDialog('rebuild')}>
            <RotateCcw /> Reprendre les lignes des OR
          </Button>
        )}
        <Button variant="ghost" className="w-full text-destructive" onClick={() => onDialog('delete')}>
          <Trash2 /> Supprimer le brouillon
        </Button>
      </div>
    </section>
  );
}

/** Relance automatique du lundi pour cette facture : coupée en cas de litige ou d'accord de paiement. */
function AutoRemindersSwitch({ detail }: { detail: InvoiceDetail }) {
  const { invoiceOff, clientOff } = detail.autoReminders;
  const toggle = useInvoiceMutation(
    (enabled: boolean) => setInvoiceAutoReminders(detail.invoice.id, enabled),
    (_data, enabled) =>
      enabled ? 'Relance automatique réactivée' : 'Facture exclue de la relance automatique',
  );
  return (
    <div className="row gap-3">
      <Switch
        id="invoice-auto-reminders"
        checked={!invoiceOff && !clientOff}
        disabled={clientOff || toggle.isPending}
        onCheckedChange={(checked) => toggle.mutate(checked)}
      />
      <span className="col gap-0">
        <Label htmlFor="invoice-auto-reminders" className="text-[13.5px]">
          Relance automatique le lundi
        </Label>
        <span className="hint">
          {clientOff
            ? 'Client exclu des relances automatiques (fiche client).'
            : 'À couper en cas de litige ou d’accord de paiement.'}
        </span>
      </span>
    </div>
  );
}

function IssuedPanel({
  detail,
  onDialog,
  pdf,
  canCancelPayments,
  canExcludeFromStats,
}: {
  detail: InvoiceDetail;
  onDialog: (d: Dialog) => void;
  pdf: ReturnType<typeof useInvoicePdf>;
  /** Annuler un paiement : réservé à la direction (règle de la base). */
  canCancelPayments: boolean;
  /** Sortir la facture des statistiques : réservé à la direction. */
  canExcludeFromStats: boolean;
}) {
  // Paiements, avoirs et relances : le comptable les consulte, le bureau les saisit.
  const { data: profile } = useProfile();
  const canSettle = profile?.role !== 'accountant';
  const [paymentToCancel, setPaymentToCancel] = useState<Payment | null>(null);
  // « ?envoyer=1 » : facture qui vient d'être émise (travaux avant devis), envoyée au client tout de suite
  const [params, setParams] = useSearchParams();
  const autoSend = params.get('envoyer') === '1';
  const { invoice, payments, paymentEvents, creditNotes, dueDateChanges, accountType } = detail;
  const partsOf = (payment: Payment) =>
    (payment.receipt_id ? detail.receiptParts[payment.receipt_id] : undefined) ?? [];
  const balance = invoice.balance_due ?? 0;
  const credited = invoice.credited_ttc ?? 0;
  const paid = invoice.paid_ttc ?? 0;
  const overpaid = overpaidAmount(invoice);
  // Paiement annulé : il reste affiché, avec son écriture d'annulation
  const cancelledIds = new Set(payments.map((payment) => payment.reverses_payment_id).filter(Boolean));
  const settled = invoice.total_ttc > 0 ? Math.min(100, ((paid + credited) / invoice.total_ttc) * 100) : 0;
  return (
    <>
      <section data-slot="card" className="card" aria-labelledby="invoice-actions">
        <div className="card-h">
          <h2 className="h2" id="invoice-actions">
            Actions
          </h2>
        </div>
        <div className="card-b col gap-2">
          {canSettle && balance > 0.01 && (
            <Button className="w-full" onClick={() => onDialog('payment')}>
              <Wallet /> Enregistrer un paiement
            </Button>
          )}
          <Button
            variant={canSettle && balance > 0.01 ? 'outline' : 'default'}
            className="w-full"
            disabled={pdf.invoicePdf.isPending}
            onClick={() => pdf.invoicePdf.mutate({ detail, proforma: false })}
          >
            <FileDown /> PDF de la facture
          </Button>
          <ShareInvoiceButtons
            invoice={invoice}
            canRemind={canSettle}
            autoSend={autoSend}
            onAutoSendDone={() => setParams({}, { replace: true })}
          />
          {canSettle && credited < invoice.total_ttc - 0.01 && (
            <Button variant="outline" className="w-full" onClick={() => onDialog('credit')}>
              <FileMinus /> Générer un avoir
            </Button>
          )}
        </div>
      </section>
      {canExcludeFromStats && <InvoiceStatsCard invoice={invoice} />}
      <InvoiceClientMessagesCard invoice={invoice} />
      <section data-slot="card" className="card" aria-label="Solde">
        <div className="card-h">
          <h2 className="h2">Encaissement</h2>
          <InvoiceStatusBadge invoice={invoice} />
        </div>
        <div className="card-b col gap-3">
          <dl className="g3 gap-2">
            <div className="col gap-0.5">
              <dt className="hint">Total TTC</dt>
              <dd className="num b">{formatEuro(invoice.total_ttc)}</dd>
            </div>
            <div className="col gap-0.5">
              <dt className="hint">Payé</dt>
              <dd className="num b up">{formatEuro(paid)}</dd>
            </div>
            <div className="col gap-0.5">
              <dt className="hint">Reste dû</dt>
              <dd className={`num b ${balance > 0.01 ? 'down' : ''}`}>{formatEuro(balance)}</dd>
            </div>
            {credited > 0 && (
              <div className="col gap-0.5">
                <dt className="hint">Avoirs</dt>
                <dd className="num b">{formatEuro(credited)}</dd>
              </div>
            )}
          </dl>
          {overpaid > 0.01 && (
            <p className="alert s-warn px-3 py-2">
              Trop-perçu de {formatEuro(overpaid)} : à rendre au client ou à déduire d’une prochaine facture.
            </p>
          )}
          <div className="bar s-ok" aria-hidden>
            <i style={{ width: `${settled}%` }} />
          </div>
          <div className="row between gap-2">
            <span className="col gap-0">
              <span>
                Échéance <b className="num">{formatDate(invoice.due_date)}</b>
              </span>
              <span className="hint">Client {ACCOUNT_TYPES[accountType].toLowerCase()}</span>
            </span>
            {balance > 0.01 && (
              <Button variant="outline" size="sm" onClick={() => onDialog('due_date')}>
                <CalendarClock /> Modifier l’échéance
              </Button>
            )}
          </div>
          {dueDateChanges.length > 0 && (
            <ul aria-label="Échéances déplacées" className="hint">
              {dueDateChanges.map((change) => (
                <li key={change.id}>
                  Échéance du {formatDate(change.old_date)} reportée au {formatDate(change.new_date)} ·{' '}
                  {recordedLabel(change.changed_at, change.changer?.full_name)}
                </li>
              ))}
            </ul>
          )}
          {invoice.reminders_count > 0 && (
            <p className="hint">
              {invoice.reminders_count} relance{invoice.reminders_count > 1 ? 's' : ''}, la dernière le{' '}
              {formatDate(invoice.last_reminder_at)}
            </p>
          )}
          {canSettle && balance > 0.01 && <AutoRemindersSwitch detail={detail} />}
          {payments.length > 0 && (
            <ul aria-label="Paiements">
              {payments.map((payment) => {
                const reversal = payment.reverses_payment_id !== null;
                const cancelled = cancelledIds.has(payment.id);
                const parts = reversal ? [] : partsOf(payment);
                return (
                  <li key={payment.id} className="row between gap-2 border-t py-2.5">
                    <span className="col min-w-0 gap-0">
                      <b>
                        {PAYMENT_METHODS[payment.method]}
                        {reversal && ' · annulation'}
                      </b>
                      <span className="hint">
                        {reversal ? 'Le' : 'Payé le'} {formatDate(payment.paid_on)}
                        {payment.note && ` · ${payment.note}`}
                      </span>
                      {parts.length > 1 && (
                        <span className="hint">
                          Part d’un règlement de <b className="num">{formatEuro(receiptAmount(parts))}</b>,
                          avec{' '}
                          {parts
                            .filter((part) => part.invoiceId !== invoice.id)
                            .map((part) => part.number)
                            .join(', ')}
                        </span>
                      )}
                      {payment.cancel_reason && <span className="hint">Motif : {payment.cancel_reason}</span>}
                      <span className="hint">
                        {recordedLabel(payment.created_at, payment.recorder?.full_name)}
                      </span>
                    </span>
                    <span className="row shrink-0 gap-2">
                      {cancelled && <span className="badge s-grey">Annulé</span>}
                      <b className={reversal || cancelled ? 'num muted' : 'num'}>
                        {formatEuro(payment.amount_ttc)}
                      </b>
                      {canCancelPayments && !reversal && !cancelled && (
                        <button
                          type="button"
                          className="ibtn sm ghost text-destructive"
                          aria-label={`Annuler le paiement de ${formatEuro(payment.amount_ttc)} (${PAYMENT_METHODS[payment.method]}) du ${formatDate(payment.paid_on)}`}
                          onClick={() => setPaymentToCancel(payment)}
                        >
                          <Undo2 className="i s" />
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
          {payments.length > 0 && !canCancelPayments && (
            <p className="hint">Erreur de saisie sur un paiement ? La direction peut l’annuler.</p>
          )}
          {paymentEvents.length > 0 && (
            <div className="col gap-1 border-t pt-2.5">
              <h3 className="overline">Historique des règlements</h3>
              <ul aria-label="Historique des règlements" className="col gap-2">
                {paymentEvents.map((event) => (
                  <li key={event.id} className="col gap-0">
                    <b>
                      {PAYMENT_EVENTS[event.kind as keyof typeof PAYMENT_EVENTS].title} :{' '}
                      <span className="num">{formatEuro(event.amount_ttc)}</span>
                    </b>
                    <span className="hint">
                      {PAYMENT_METHODS[event.method]} · payé le {formatDate(event.paid_on)}
                      {event.note && ` · ${event.note}`}
                    </span>
                    <span className="hint">
                      {PAYMENT_EVENTS[event.kind as keyof typeof PAYMENT_EVENTS].stamp(
                        event.happened_at,
                        event.actor?.full_name,
                      )}
                    </span>
                    {event.reason && <span className="hint">Motif : {event.reason}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </section>
      <InvoiceRemindersCard invoice={invoice} client={detail.client} canAct={canSettle} />
      {creditNotes.length > 0 && (
        <section data-slot="card" className="card" aria-label="Avoirs">
          <div className="card-h">
            <h2 className="h2">Avoirs</h2>
            <span className="cnt">{creditNotes.length}</span>
          </div>
          <ul>
            {creditNotes.map((note) => (
              <li key={note.id} className="li">
                <span className="c2 min-w-0">
                  <b>{note.number}</b>
                  <span>
                    {formatDate(note.issued_at)}
                    {note.reason && ` · ${note.reason}`}
                  </span>
                </span>
                <span className="row gap-2">
                  <b className="num down">−{formatEuro(note.total_ttc)}</b>
                  <button
                    type="button"
                    className="ibtn sm"
                    aria-label={`PDF de l’avoir ${note.number}`}
                    onClick={() => pdf.creditNotePdf.mutate({ creditNote: note, invoice })}
                  >
                    <FileDown className="i s" />
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {paymentToCancel && (
        <CancelPaymentDialog
          payment={paymentToCancel}
          parts={partsOf(paymentToCancel)}
          onClose={() => setPaymentToCancel(null)}
        />
      )}
    </>
  );
}

/** Facture : brouillon modifiable, puis facture émise figée (encaissements, avoirs). */
export function InvoicePage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const detail = useInvoice(id);
  const settings = useSettings();
  const { data: profile } = useProfile();
  const isDirection = profile?.role === 'direction';
  const pdf = useInvoicePdf();
  const missing = useMissingQuoteLines(id, detail.data?.invoice.status === 'draft').data ?? [];
  const pendingParts = usePendingParts(id, detail.data?.invoice.status === 'draft').data ?? [];
  const [dialog, setDialog] = useState<Dialog>(null);
  const close = () => setDialog(null);

  const addLine = useInvoiceMutation((line: NewInvoiceLine) => addInvoiceLine(id, line), null);
  const reorder = useInvoiceMutation((ids: string[]) => reorderInvoiceLines(id, ids), null);
  const setServiceDate = useInvoiceMutation(
    (date: string) => updateInvoiceDraft(id, { service_date: date || null }),
    null,
  );
  const issue = useInvoiceMutation(
    async () => {
      const number = await issueInvoice(id);
      close();
      return number;
    },
    (number) => `Facture ${number} émise`,
  );
  const pay = useInvoiceMutation((input: PaymentInput) => addPayment(id, input), 'Paiement enregistré');
  const dueDate = useInvoiceMutation(async (date: string) => {
    await setInvoiceDueDate(id, date);
    close();
  }, 'Échéance modifiée');
  const credit = useInvoiceMutation(
    (input: CreditNoteInput) => addCreditNote(id, input),
    (note) => `Avoir ${note.number} généré`,
  );
  const soldTires = useQuery({
    queryKey: [...invoicesKey, id, 'sold-tires'],
    queryFn: () => fetchSoldTires(id),
    enabled: dialog === 'credit',
  });
  const rebuild = useInvoiceMutation(async (orderIds: string[]) => {
    const newId = await rebuildInvoiceDraft(id, orderIds);
    close();
    await navigate(`/factures/${newId}`, { replace: true });
  }, 'Lignes reprises des OR');
  const remove = useInvoiceMutation(async () => {
    await deleteInvoiceDraft(id);
    await navigate('/factures', { replace: true });
  }, 'Brouillon supprimé');

  if (detail.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (detail.isError) return <p className="text-destructive">Impossible de charger cette facture.</p>;
  if (!detail.data) {
    return (
      <div className="col items-center gap-4 py-16 text-center">
        <h1 className="title">Facture introuvable</h1>
        <Button asChild>
          <Link to="/factures">Retour aux factures</Link>
        </Button>
      </div>
    );
  }

  const data = detail.data;
  const { invoice, lines, client } = data;
  const draft = invoice.status === 'draft';
  const totals = computeTotals(lines);
  const vatRate = settings.data?.company.default_vat_rate ?? 20;
  const singleOrder = invoice.repair_order_ids.length === 1 ? invoice.repair_order_ids[0] : undefined;
  const grouped = invoice.repair_order_ids.length > 1;
  // Ni OR ni immatriculation : sa copie est une facture sans véhicule, réservée à la direction (contrôlé par la base)
  const noVehicle = invoice.repair_order_ids.length === 0 && !invoice.vehicle_label?.trim();
  const margin = invoice.vat_scheme === 'margin';
  const vehicleSale = lines.some((line) => line.line_type === 'vehicle');

  return (
    <>
      <PageHeader
        back={{ to: '/factures', label: 'Retour aux factures' }}
        crumbs={[{ label: 'Factures', to: '/factures' }, { label: invoice.number ?? 'Brouillon' }]}
        title={
          <>
            <span>{invoice.number ? `Facture ${invoice.number}` : 'Facture · brouillon'}</span>
            <InvoiceStatusBadge invoice={invoice} />
            <OutOfStatsBadge invoice={invoice} />
            {issuedBeforeGoLive(invoice.issued_at, settings.data?.company.go_live_on) && (
              <span
                className="badge s-grey"
                title="Facture d’essai : hors statistiques, pilotage et export comptable"
              >
                Avant mise en service
              </span>
            )}
          </>
        }
        actions={
          <>
            {singleOrder && profile?.role !== 'accountant' && (
              <Button variant="ghost" asChild>
                <Link to={`/or/${singleOrder}`}>
                  <ArrowLeft /> Retour à l’OR {invoice.repair_order_numbers[0] ?? ''}
                </Link>
              </Button>
            )}
            {/* SAV : nouvel OR de reprise de l'OR facturé (au choix si la facture en groupe plusieurs) */}
            {!draft && profile?.role !== 'accountant' && (
              <SavButton
                orders={invoice.repair_order_ids.map((id, index) => ({
                  id,
                  number: invoice.repair_order_numbers[index] ?? '',
                }))}
              />
            )}
            {!vehicleSale && (isDirection || !noVehicle) && (
              <DuplicateButton
                label="Dupliquer la facture"
                duplicate={() => duplicateInvoice(invoice.id)}
                path={(copy) => `/factures/${copy}`}
                success="Facture dupliquée en brouillon"
              />
            )}
          </>
        }
      />

      <div className="split grid-cols-1! lg:grid-cols-[minmax(0,1fr)_360px]!">
        <div className="col min-w-0 gap-5">
          <section data-slot="card" className="card overflow-hidden" aria-label="Facture">
            <div className="row top flex-wrap justify-between gap-5 border-b px-6 py-[22px]">
              <div className="col gap-1">
                <h2 className="disp text-[30px] leading-none font-bold tracking-[.06em]">FACTURE</h2>
                <span className="hint">
                  {invoice.number
                    ? `N° ${invoice.number} · émise le ${formatDate(invoice.issued_at)} · échéance ${formatDate(invoice.due_date)}${invoice.sent_at ? ` · envoyée le ${formatDate(invoice.sent_at)}` : ''}`
                    : 'Brouillon : numéro attribué à l’émission'}
                </span>
              </div>
              <div className="grid w-full max-w-[540px] gap-7 sm:grid-cols-2">
                <div className="col gap-0.5">
                  <span className="overline">Client :</span>
                  <b>{invoice.client_name ?? '-'}</b>
                  {!draft && invoice.client_address && (
                    <span className="hint whitespace-pre-line">{invoice.client_address}</span>
                  )}
                </div>
                {!noVehicle && (
                  <div className="col gap-0.5">
                    <span className="overline">Véhicule :</span>
                    <b className="plate">{invoice.vehicle_label ?? '-'}</b>
                    <span className="hint">
                      {invoice.mileage !== null && `${invoice.mileage.toLocaleString('fr-FR')} km · `}
                      {grouped && `Facture groupée (${invoice.repair_order_ids.length} OR) · `}
                      {invoice.repair_order_ids.map((orderId, index) => (
                        <span key={orderId}>
                          {index > 0 && ', '}
                          <OfficeLink linkClassName="ul" to={`/or/${orderId}`}>
                            {invoice.repair_order_numbers[index]}
                          </OfficeLink>
                        </span>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {draft ? (
              <div className="row flex-wrap items-end gap-3.5 border-b px-6 py-3.5">
                <div className="field w-[220px]">
                  <Label htmlFor="service-date">
                    {vehicleSale ? 'Date de la vente' : 'Date de la prestation'}
                  </Label>
                  <Input
                    id="service-date"
                    type="date"
                    defaultValue={invoice.service_date ?? ''}
                    key={invoice.service_date ?? ''}
                    onBlur={(event) => {
                      if (event.target.value !== (invoice.service_date ?? ''))
                        setServiceDate.mutate(event.target.value);
                    }}
                  />
                </div>
                <span className="hint pb-3">Vide : date d’émission.</span>
              </div>
            ) : (
              <div className="border-b px-6 py-4">
                <Alert>
                  <Lock />
                  <AlertDescription>
                    Facture émise : elle ne se modifie plus. Une correction passe par un avoir.
                  </AlertDescription>
                </Alert>
              </div>
            )}

            {draft && pendingParts.length > 0 && (
              <div className="border-b px-6 py-3.5">
                <PendingParts parts={pendingParts} />
              </div>
            )}
            {draft && missing.length > 0 && (
              <div className="border-b px-6 py-3.5">
                <MissingQuoteLines invoiceId={invoice.id} lines={missing} />
              </div>
            )}
            <section aria-label="Lignes de la facture">
              <LineColumns ttc={margin} />
              {lines.length === 0 ? (
                <p className="hint px-6 py-3">Aucune ligne : rien à facturer pour l’instant.</p>
              ) : draft ? (
                // Brouillon : lignes déplaçables ; facture émise : ordre figé
                <SortableLines lines={lines} onReorder={(ids) => reorder.mutate(ids)}>
                  {(line, drag) => (
                    <InvoiceLineItem
                      key={line.id}
                      line={line}
                      vehicleType={data.vehicleType}
                      locked={false}
                      drag={drag}
                    />
                  )}
                </SortableLines>
              ) : (
                <ul>
                  {lines.map((line) => (
                    <InvoiceLineItem key={line.id} line={line} vehicleType={data.vehicleType} locked />
                  ))}
                </ul>
              )}
            </section>
            {draft && !margin && (
              <div className="col gap-3 border-t bg-head px-6 py-3">
                {singleOrder && (
                  <OilChangeSuggestion
                    repairOrderId={singleOrder}
                    documentLines={lines.map((line) => line.description)}
                    laborRate={data.laborRate}
                    onAdd={({ hours, ...line }) =>
                      addLine.mutateAsync({
                        repair_order_id: singleOrder,
                        position: nextPositionOf(lines),
                        vat_rate: vatRate,
                        discount_percent: data.clientDiscount,
                        billed_hours: hours ?? null,
                        ...line,
                      })
                    }
                  />
                )}
                <AddLineButtons
                  vehicleType={data.vehicleType}
                  laborRate={data.laborRate}
                  lines={lines}
                  tires={{
                    documentLabel: 'facture',
                    repairOrderId: singleOrder ?? null,
                    repairOrderNumber: null,
                  }}
                  onAdd={({ hours, ...line }) =>
                    addLine.mutateAsync({
                      repair_order_id: singleOrder ?? null,
                      position: nextPositionOf(lines),
                      vat_rate: vatRate,
                      discount_percent: line.line_type === 'text' ? 0 : data.clientDiscount,
                      billed_hours: hours ?? null,
                      ...line,
                    })
                  }
                />
              </div>
            )}
            <div className="flex justify-end border-t px-6 py-[18px]">
              {margin ? (
                <dl
                  className="ml-auto grid w-full max-w-[280px] grid-cols-[1fr_auto] items-baseline gap-x-4 text-right"
                  aria-label="Totaux"
                >
                  <dt className="b">Prix de vente TTC</dt>
                  <dd className="num font-display text-[22px] font-bold">{formatEuro(invoice.total_ttc)}</dd>
                </dl>
              ) : (
                <TotalsList
                  totals={draft ? totals : { ...totals, ht: invoice.total_ht, ttc: invoice.total_ttc }}
                  offered={offeredTotal(lines)}
                />
              )}
            </div>
          </section>
          {isDirection && <InvoiceEmployeesCard invoiceId={invoice.id} lines={lines} />}
          {draft && <ClientBillingCard clientId={invoice.client_id} client={client} />}
        </div>

        <div className="col gap-5">
          {draft ? (
            <>
              <DraftActions detail={data} onDialog={setDialog} pdf={pdf} />
              {isDirection && <InvoiceStatsCard invoice={invoice} />}
              <InvoiceClientMessagesCard invoice={invoice} />
              <InvoiceVatCard invoice={invoice} />
              <div className="alert s-blue">
                <Info className="i" />
                <span>
                  Brouillon : le numéro est attribué à l’émission. Une fois émise, la facture ne se modifie
                  plus.
                </span>
              </div>
            </>
          ) : (
            <>
              <IssuedPanel
                detail={data}
                onDialog={setDialog}
                pdf={pdf}
                canCancelPayments={isDirection}
                canExcludeFromStats={isDirection}
              />
              <InvoiceVatCard invoice={invoice} />
            </>
          )}
        </div>
      </div>

      {dialog === 'issue' && (
        <IssueDialog
          blockers={issueBlockers(client, pendingParts.length)}
          warnings={issueWarnings(lines, client, missing.length)}
          totalTtc={totals.ttc}
          pending={issue.isPending}
          onConfirm={() => issue.mutate(undefined)}
          onClose={close}
        />
      )}
      {dialog === 'payment' && (
        <PaymentDialog
          number={invoice.number ?? ''}
          totalTtc={invoice.total_ttc}
          balance={invoice.balance_due ?? 0}
          defaultMethod={defaultPaymentMethod(data.accountType)}
          pending={pay.isPending}
          onSubmit={(input) => pay.mutate(input, { onSuccess: close })}
          onClose={close}
        />
      )}
      {dialog === 'due_date' && (
        <DueDateDialog
          number={invoice.number ?? ''}
          dueDate={invoice.due_date}
          issuedOn={parisDay(invoice.issued_at)}
          pending={dueDate.isPending}
          onSubmit={(date) => dueDate.mutate(date)}
          onClose={close}
        />
      )}
      {dialog === 'credit' && !soldTires.isPending && (
        <CreditNoteDialog
          number={invoice.number ?? ''}
          suggestion={creditSuggestion(invoice, lines, vatRate)}
          margin={invoice.vat_scheme === 'margin'}
          soldTires={soldTires.data ?? 0}
          pending={credit.isPending}
          onSubmit={(input) =>
            credit.mutate(input, {
              onSuccess: (note) => {
                close();
                pdf.creditNotePdf.mutate({ creditNote: note, invoice });
              },
            })
          }
          onClose={close}
        />
      )}
      <ConfirmDialog
        open={dialog === 'rebuild'}
        onOpenChange={(open) => !open && close()}
        title="Reprendre les lignes des OR ?"
        description="Le brouillon est refait à partir des travaux, pièces, sous-traitance et consommables actuels des OR : les modifications faites ici sont perdues."
        confirmLabel="Reprendre les lignes"
        pending={rebuild.isPending}
        onConfirm={() => rebuild.mutate(invoice.repair_order_ids)}
      />
      <ConfirmDialog
        open={dialog === 'delete'}
        onOpenChange={(open) => !open && close()}
        title="Supprimer ce brouillon ?"
        description="Les OR restent à facturer ; aucun numéro n’a été attribué."
        confirmLabel="Supprimer"
        destructive
        pending={remove.isPending}
        onConfirm={() => remove.mutate(undefined)}
      />
      <PdfPreviewDialog file={pdf.file} onClose={pdf.close} />
    </>
  );
}
