import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye, Printer, Save } from 'lucide-react';
import { toast } from 'sonner';
import { PdfPreviewDialog, type PdfFile } from '@/components/PdfPreviewDialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { loadPdfContext } from '@/features/documents/pdf-context';
import { uploadFile } from '@/features/files/api';
import { formatDate } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { errorMessage } from '@/lib/error-message';
import { formatEuro } from '@/lib/numbers';
import {
  createFormalNotice,
  fetchInvoiceReminders,
  fetchNoticeInvoices,
  formalNoticesKey,
  formalNoticeText,
  printPdf,
  type NoticeInvoice,
} from './formal-notice';

interface Client {
  id: string;
  name: string;
  billing_address: string | null;
  siret: string | null;
}

/**
 * Lettre de mise en demeure du client : toutes ses factures émises encore dues et échues, dates des
 * relances, texte modifiable avant impression. « Enregistrer » garde le PDF et la lettre (à marquer
 * ensuite « envoyée en recommandé »).
 */
export function FormalNoticeDialog({ client, onClose }: { client: Client; onClose: () => void }) {
  const queryClient = useQueryClient();
  const today = todayIso();
  const invoices = useQuery({
    queryKey: [...formalNoticesKey, 'invoices', client.id, today],
    queryFn: () => fetchNoticeInvoices(client.id, today),
  });
  const ids = (invoices.data ?? []).map((invoice) => invoice.invoice_id);
  const reminders = useQuery({
    queryKey: [...formalNoticesKey, 'reminders', ...ids],
    queryFn: () => fetchInvoiceReminders(ids),
    enabled: invoices.isSuccess,
  });
  // Texte proposé une fois les factures et relances connues ; modifié ensuite à la main
  const [edited, setEdited] = useState<string | null>(null);
  const proposed = invoices.data && reminders.data ? formalNoticeText(invoices.data, reminders.data) : null;
  const text = edited ?? proposed;
  const setText = setEdited;
  const [preview, setPreview] = useState<PdfFile | null>(null);

  const list: NoticeInvoice[] = invoices.data ?? [];
  const total = list.reduce((sum, invoice) => sum + invoice.balance_due, 0);
  const ready = list.length > 0 && Boolean(text?.trim());

  const buildPdf = async () => {
    const [{ settings, logo }, { buildFormalNoticePdf }] = await Promise.all([
      loadPdfContext(),
      import('./formal-notice-pdf'),
    ]);
    const { doc, fileName } = await buildFormalNoticePdf({
      client,
      invoices: list,
      text: text ?? '',
      company: settings.company,
      logo,
    });
    return { blob: doc.output('blob'), fileName };
  };

  const show = useMutation({
    mutationFn: async () => setPreview(await buildPdf()),
    onError: (error) => toast.error(errorMessage(error, 'Aperçu impossible')),
  });
  const print = useMutation({
    mutationFn: async () => printPdf((await buildPdf()).blob),
    onError: (error) => toast.error(errorMessage(error, 'Impression impossible')),
  });
  const save = useMutation({
    mutationFn: async () => {
      const pdf = await buildPdf();
      const file = new File([pdf.blob], pdf.fileName, { type: 'application/pdf' });
      const fileId = await uploadFile(file, { category: 'document_pdf', name: pdf.fileName });
      await createFormalNotice({ clientId: client.id, invoiceIds: ids, intro: text ?? '', fileId });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: formalNoticesKey });
      toast.success('Mise en demeure enregistrée dans les documents du client');
      onClose();
    },
    onError: (error) => toast.error(errorMessage(error, 'Lettre non enregistrée')),
  });

  return (
    <>
      <Dialog open onOpenChange={(open) => !open && onClose()}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Mise en demeure · {client.name}</DialogTitle>
            <DialogDescription>
              Lettre à imprimer et envoyer en recommandé avec accusé de réception. Relis et modifie le texte
              avant impression.
            </DialogDescription>
          </DialogHeader>

          {invoices.isPending && <p className="hint">Chargement des factures…</p>}
          {invoices.isSuccess && list.length === 0 && (
            <p className="alert s-warn px-3 py-2">Aucune facture échue et encore due pour ce client.</p>
          )}
          {list.length > 0 && (
            <ul aria-label="Factures reprises dans la lettre" className="col gap-1 rounded-[7px] border p-3">
              {list.map((invoice) => (
                <li key={invoice.invoice_id} className="row between gap-3 text-[13px]">
                  <span>
                    <b>{invoice.number}</b> · du {formatDate(invoice.issued_at)}, échue le{' '}
                    {formatDate(invoice.due_date)}
                  </span>
                  <b className="num">{formatEuro(invoice.balance_due)}</b>
                </li>
              ))}
              <li className="row between gap-3 border-t pt-1.5 text-[13px]">
                <span className="hint">Total restant dû</span>
                <b className="num">{formatEuro(total)}</b>
              </li>
            </ul>
          )}

          <div className="field">
            <Label htmlFor="formal-notice-text">Texte de la lettre</Label>
            <Textarea
              id="formal-notice-text"
              rows={14}
              maxLength={4000}
              value={text ?? ''}
              disabled={text === null}
              onChange={(event) => setText(event.target.value)}
            />
            <p className="hint">
              Le tableau des factures s’imprime après le deuxième paragraphe. Mentions légales (article 1344
              du Code civil, article L441-10 du Code de commerce, indemnité de 40 €) à faire relire.
            </p>
          </div>

          <DialogFooter className="gap-2">
            <Button variant="outline" disabled={!ready || show.isPending} onClick={() => show.mutate()}>
              <Eye /> Aperçu
            </Button>
            <Button variant="outline" disabled={!ready || print.isPending} onClick={() => print.mutate()}>
              <Printer /> Imprimer
            </Button>
            <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>
              <Save /> {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <PdfPreviewDialog file={preview} onClose={() => setPreview(null)} />
    </>
  );
}
