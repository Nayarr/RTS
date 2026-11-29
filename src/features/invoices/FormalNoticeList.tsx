import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { FileDown, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchFileUrls } from '@/features/files/api';
import { formatDate } from '@/features/repair-orders/constants';
import { errorMessage } from '@/lib/error-message';
import { formatEuro } from '@/lib/numbers';
import { formalNoticesKey, markFormalNoticeSent, type FormalNotice } from './formal-notice';

/** Lettres de mise en demeure : PDF gardé, envoi en recommandé noté (numéro facultatif). */
export function FormalNoticeList({ notices, canSend }: { notices: FormalNotice[]; canSend: boolean }) {
  const queryClient = useQueryClient();
  const [sending, setSending] = useState<FormalNotice | null>(null);
  const [number, setNumber] = useState('');

  const open = useMutation({
    mutationFn: async (fileId: string) => {
      const urls = await fetchFileUrls([fileId]);
      const url = urls[fileId];
      if (!url) throw new Error('PDF introuvable');
      window.open(url, '_blank', 'noopener');
    },
    onError: (error) => toast.error(errorMessage(error, 'PDF impossible à ouvrir')),
  });
  const markSent = useMutation({
    mutationFn: (notice: FormalNotice) => markFormalNoticeSent(notice.id, number),
    onSuccess: async () => {
      setSending(null);
      await queryClient.invalidateQueries({ queryKey: formalNoticesKey });
      toast.success('Mise en demeure notée envoyée en recommandé');
    },
    onError: (error) => toast.error(errorMessage(error, 'Envoi non enregistré')),
  });

  return (
    <>
      <ul aria-label="Mises en demeure" className="col gap-2">
        {notices.map((notice) => (
          <li key={notice.id} className="row between gap-2 rounded-[7px] border px-3 py-2">
            <span className="col min-w-0 gap-0">
              <b className="text-[13px]">
                Mise en demeure du {formatDate(notice.created_at)} ·{' '}
                <span className="num">{formatEuro(notice.total_due)}</span>
              </b>
              <span className="hint">
                {notice.sent_at
                  ? `Envoyée en recommandé le ${formatDate(notice.sent_at)}${notice.registered_number ? ` (n° ${notice.registered_number})` : ''}`
                  : 'À envoyer en recommandé'}
              </span>
            </span>
            <span className="row shrink-0 gap-1.5">
              {notice.file_id && (
                <button
                  type="button"
                  className="ibtn sm"
                  aria-label={`PDF de la mise en demeure du ${formatDate(notice.created_at)}`}
                  disabled={open.isPending}
                  onClick={() => notice.file_id && open.mutate(notice.file_id)}
                >
                  <FileDown className="i s" />
                </button>
              )}
              {canSend && !notice.sent_at && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setNumber('');
                    setSending(notice);
                  }}
                >
                  <Mail /> Marquer envoyée
                </Button>
              )}
            </span>
          </li>
        ))}
      </ul>
      {sending && (
        <ConfirmDialog
          open
          onOpenChange={(value) => !value && setSending(null)}
          title="Mise en demeure envoyée en recommandé ?"
          description="La date d’envoi est notée sur la lettre et dans l’historique des OR concernés."
          confirmLabel="Marquer envoyée"
          pending={markSent.isPending}
          onConfirm={() => markSent.mutate(sending)}
        >
          <div className="space-y-2">
            <Label htmlFor="formal-notice-number">N° de recommandé (facultatif)</Label>
            <Input
              id="formal-notice-number"
              maxLength={40}
              className="num"
              value={number}
              onChange={(event) => setNumber(event.target.value)}
            />
          </div>
        </ConfirmDialog>
      )}
    </>
  );
}
