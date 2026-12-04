import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { FileText, TriangleAlert } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { formatDate } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import type { ClientBilling, InvoiceOverview } from './api';
import {
  autoRemindersDone,
  fetchInvoiceFormalNotices,
  fetchInvoiceReminders,
  formalNoticesKey,
  lateDays,
  reminderTimeline,
} from './formal-notice';
import { FormalNoticeDialog } from './FormalNoticeDialog';
import { FormalNoticeList } from './FormalNoticeList';

const LEVEL_COLORS = { 1: 'bg-[#2a6b52]', 2: 'bg-[#c98a00]', 3: 'bg-[#8d362d]' } as const;

/**
 * « Relances de paiement » : les trois niveaux de la relance automatique (date d'envoi), relances
 * manuelles, puis la mise en demeure (lettre à préparer, PDF, envoi en recommandé).
 */
export function InvoiceRemindersCard({
  invoice,
  client,
  canAct,
}: {
  invoice: InvoiceOverview;
  client: ClientBilling;
  /** Préparer et noter la lettre : bureau (le comptable consulte). */
  canAct: boolean;
}) {
  const reminders = useQuery({
    queryKey: [...formalNoticesKey, 'reminders', invoice.id],
    queryFn: () => fetchInvoiceReminders([invoice.id]),
  });
  const notices = useQuery({
    queryKey: [...formalNoticesKey, 'invoice', invoice.id],
    queryFn: () => fetchInvoiceFormalNotices(invoice.id),
  });
  const [preparing, setPreparing] = useState(false);
  const list = reminders.data ?? [];
  const balance = invoice.balance_due ?? 0;
  const late = lateDays(invoice.due_date, todayIso());
  const manual = list.filter((reminder) => reminder.auto_level === null);
  const done = autoRemindersDone(list);
  const noticeList = notices.data ?? [];
  if (balance <= 0.01 && list.length === 0 && noticeList.length === 0) return null;

  return (
    <section data-slot="card" className="card" aria-labelledby="invoice-reminders">
      <div className="card-h">
        <h2 className="h2" id="invoice-reminders">
          Relances de paiement
        </h2>
        {balance > 0.01 && late > 0 && (
          <span className="badge s-bad">
            {formatEuro(balance)} dus · {late} j de retard
          </span>
        )}
      </div>
      <div className="card-b col gap-3">
        <ol aria-label="Relances automatiques" className="col gap-3">
          {reminderTimeline(list).map((step) => (
            <li key={step.level} className="row top gap-3">
              <span
                className={cn(
                  'grid size-6 shrink-0 place-items-center rounded-full text-[11.5px] font-semibold text-white',
                  step.sent ? LEVEL_COLORS[step.level] : 'bg-[#b8bcb8]',
                )}
                aria-hidden
              >
                {step.level}
              </span>
              <span className="col min-w-0 flex-1 gap-0.5">
                <span className="row between gap-2">
                  <b className="text-[13.5px]">{step.title}</b>
                  <span className={cn('badge', step.sent ? 's-ok' : 's-grey')}>
                    {step.sent ? 'Envoyée' : 'Pas encore'}
                  </span>
                </span>
                <span className="hint">
                  {step.sent ? `${formatDate(step.sent.sent_at)} · e-mail automatique` : 'Relance du lundi'}
                </span>
                <span className="text-[12.5px]">{step.excerpt}</span>
              </span>
            </li>
          ))}
        </ol>
        {manual.length > 0 && (
          <p className="hint">
            Relance{manual.length > 1 ? 's' : ''} manuelle{manual.length > 1 ? 's' : ''} :{' '}
            {manual.map((reminder) => formatDate(reminder.sent_at)).join(', ')}
          </p>
        )}

        <div className="row top gap-3 border-t pt-3">
          <span
            className="grid size-6 shrink-0 place-items-center rounded-full border border-destructive"
            aria-hidden
          >
            <TriangleAlert className="size-3.5 text-destructive" />
          </span>
          <span className="col min-w-0 flex-1 gap-1.5">
            <b className="text-[13.5px] text-destructive">Mise en demeure</b>
            <span className="hint">
              {done
                ? 'Trois relances sans paiement : plus d’e-mail automatique. Lettre à imprimer et envoyer en recommandé.'
                : 'Après la 3e relance restée impayée. Lettre à imprimer et envoyer en recommandé.'}
            </span>
            {canAct && balance > 0.01 && late > 0 && (
              <Button
                variant={done ? 'destructive' : 'outline'}
                size="sm"
                className="self-start"
                onClick={() => setPreparing(true)}
              >
                <FileText /> Préparer la mise en demeure
              </Button>
            )}
            {noticeList.length > 0 && <FormalNoticeList notices={noticeList} canSend={canAct} />}
          </span>
        </div>
      </div>
      {preparing && (
        <FormalNoticeDialog
          client={{
            id: invoice.client_id,
            name: client.name,
            billing_address: client.billing_address,
            siret: client.siret,
          }}
          onClose={() => setPreparing(false)}
        />
      )}
    </section>
  );
}
