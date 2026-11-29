import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';

export type FormalNotice = Tables<'formal_notices'>;

/** Relance d'une facture : automatique (niveau 1 à 3) ou manuelle. */
export interface InvoiceReminder {
  id: string;
  invoice_id: string;
  sent_at: string;
  auto_level: number | null;
}

/** Facture reprise dans la lettre : encore due, échéance dépassée. */
export interface NoticeInvoice {
  invoice_id: string;
  number: string;
  issued_at: string;
  due_date: string;
  total_ttc: number;
  balance_due: number;
}

export const REMINDER_LEVELS: Record<1 | 2 | 3, { title: string; excerpt: string }> = {
  1: {
    title: 'Rappel courtois',
    excerpt: '« Sauf erreur de notre part, la facture reste à régler… »',
  },
  2: {
    title: 'Relance ferme',
    excerpt: '« Malgré notre premier rappel… Merci de procéder au paiement sous 8 jours. »',
  },
  3: {
    title: 'Dernière relance avant mise en demeure',
    excerpt: '« Sans règlement sous 8 jours, mise en demeure, pénalités de retard et indemnité de 40 €. »',
  },
};

/** Les trois niveaux, avec la relance automatique de chacun si elle est partie. */
export function reminderTimeline(reminders: InvoiceReminder[]) {
  return ([1, 2, 3] as const).map((level) => ({
    level,
    ...REMINDER_LEVELS[level],
    sent: reminders.find((reminder) => reminder.auto_level === level) ?? null,
  }));
}

/** Mise en demeure proposée en avant après la 3e relance automatique. */
export const autoRemindersDone = (reminders: InvoiceReminder[]) =>
  reminders.some((reminder) => reminder.auto_level === 3);

const frDate = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
const euro = (value: number) =>
  `${value.toLocaleString('fr-FR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/[  ]/g, ' ')} €`;

/**
 * Texte de la lettre, modifiable avant impression : factures en retard, dates des relances, mise en demeure
 * sous 8 jours (art. 1344 du Code civil), pénalités et indemnité de 40 € (art. L441-10 du Code de commerce).
 */
export function formalNoticeText(invoices: NoticeInvoice[], reminders: InvoiceReminder[]) {
  const several = invoices.length > 1;
  const total = invoices.reduce((sum, invoice) => sum + invoice.balance_due, 0);
  const dates = [...new Set(reminders.map((reminder) => reminder.sent_at.slice(0, 10)))].sort().map(frDate);
  const list =
    dates.length === 0
      ? ''
      : dates.length === 1
        ? `notre relance du ${dates[0]}`
        : `nos relances des ${dates.slice(0, -1).join(', ')} et ${dates[dates.length - 1]}`;
  const subject = several
    ? `les factures ci-dessous, d’un montant total restant dû de ${euro(total)} TTC, restent impayées à ce jour`
    : `la facture ${invoices[0]?.number ?? ''} du ${frDate(invoices[0]?.issued_at ?? '')}, d’un montant restant dû de ${euro(total)} TTC, échue le ${frDate(invoices[0]?.due_date ?? '')}, reste impayée à ce jour`;
  return [
    'Madame, Monsieur,',
    `${list ? `Malgré ${list}, ` : ''}${subject}.`.replace(/^./, (letter) => letter.toUpperCase()),
    'Par la présente, nous vous mettons en demeure de nous régler cette somme sous huit jours à compter de la réception de ce courrier, conformément à l’article 1344 du Code civil.',
    'Conformément à l’article L441-10 du Code de commerce et à nos conditions générales, ce retard entraîne des pénalités de retard et une indemnité forfaitaire pour frais de recouvrement de 40 €.',
    'À défaut de paiement dans ce délai, nous engagerons sans autre avis la procédure de recouvrement adaptée.',
    'Nous vous prions d’agréer, Madame, Monsieur, nos salutations distinguées.',
  ].join('\n\n');
}

/** Clé des requêtes des relances et mises en demeure (sous celles des factures). */
export const formalNoticesKey = ['invoices', 'formal-notices'] as const;

/** Imprime un PDF sans quitter la page (cadre caché), sinon l'ouvre dans un onglet. */
export function printPdf(blob: Blob) {
  const url = URL.createObjectURL(blob);
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  frame.src = url;
  frame.onload = () => {
    try {
      frame.contentWindow?.focus();
      frame.contentWindow?.print();
    } catch {
      window.open(url, '_blank', 'noopener');
    }
  };
  document.body.appendChild(frame);
  setTimeout(() => {
    frame.remove();
    URL.revokeObjectURL(url);
  }, 60_000);
}

/** Jours de retard depuis l'échéance (0 avant). */
export function lateDays(dueDate: string | null, today: string) {
  if (!dueDate) return 0;
  return Math.max(0, Math.round((Date.parse(today) - Date.parse(dueDate)) / 86_400_000));
}

// ---------------------------------------------------------------- Lecture

export async function fetchInvoiceReminders(invoiceIds: string[]): Promise<InvoiceReminder[]> {
  if (invoiceIds.length === 0) return [];
  const { data, error } = await supabase
    .from('invoice_reminders')
    .select('id, invoice_id, sent_at, auto_level')
    .in('invoice_id', invoiceIds)
    .order('sent_at');
  if (error) throw error;
  return data;
}

/** Factures émises du client encore dues dont l'échéance est passée, de la plus ancienne à la plus récente. */
export async function fetchNoticeInvoices(clientId: string, today: string): Promise<NoticeInvoice[]> {
  const { data, error } = await supabase
    .from('v_invoice_balances')
    .select('invoice_id, number, issued_at, due_date, total_ttc, balance_due')
    .eq('client_id', clientId)
    .gt('balance_due', 0.01)
    .lt('due_date', today)
    .order('due_date');
  if (error) throw error;
  return data.flatMap((row) =>
    row.invoice_id && row.number && row.issued_at && row.due_date
      ? [
          {
            invoice_id: row.invoice_id,
            number: row.number,
            issued_at: row.issued_at,
            due_date: row.due_date,
            total_ttc: row.total_ttc ?? 0,
            balance_due: row.balance_due ?? 0,
          },
        ]
      : [],
  );
}

export async function fetchClientFormalNotices(clientId: string): Promise<FormalNotice[]> {
  const { data, error } = await supabase
    .from('formal_notices')
    .select('*')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

export async function fetchInvoiceFormalNotices(invoiceId: string): Promise<FormalNotice[]> {
  const { data, error } = await supabase
    .from('formal_notices')
    .select('*')
    .contains('invoice_ids', [invoiceId])
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------- Écriture

export async function createFormalNotice(input: {
  clientId: string;
  invoiceIds: string[];
  intro: string;
  fileId: string;
}): Promise<string> {
  const { data, error } = await supabase.rpc('create_formal_notice', {
    p_client_id: input.clientId,
    p_invoice_ids: input.invoiceIds,
    p_intro: input.intro,
    p_file_id: input.fileId,
  });
  if (error) throw error;
  return data;
}

export async function markFormalNoticeSent(id: string, registeredNumber: string) {
  const { error } = await supabase.rpc('mark_formal_notice_sent', {
    p_id: id,
    p_registered_number: registeredNumber.trim(),
  });
  if (error) throw error;
}
