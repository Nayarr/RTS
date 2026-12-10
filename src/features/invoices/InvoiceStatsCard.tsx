import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChartColumn } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { fetchStatsChange, setInvoiceStatsExcluded, type InvoiceOverview } from './api';
import { excludedLabel } from './domain';
import { invoicesKey, useInvoiceMutation } from './hooks';
import { OutOfStatsBadge } from './PaymentStatusBadge';

/** Direction : sort une facture de tous les indicateurs (formation, geste exceptionnel…), ou l'y remet. */
export function InvoiceStatsCard({ invoice }: { invoice: InvoiceOverview }) {
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const excluded = invoice.stats_excluded === true;
  const change = useQuery({
    queryKey: [...invoicesKey, 'stats-change', invoice.id],
    queryFn: () => fetchStatsChange(invoice.id),
    enabled: excluded,
  });
  const toggle = useInvoiceMutation(
    async (next: boolean) => {
      await setInvoiceStatsExcluded(invoice.id, next, next ? reason.trim() || null : null);
      setConfirming(false);
      setReason('');
      // Pilotage et fiche client : chiffres à recalculer
      void queryClient.invalidateQueries({ queryKey: ['reporting'] });
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
    },
    (_, next) => (next ? 'Facture sortie des statistiques' : 'Facture remise dans les statistiques'),
  );
  const name = invoice.number ? `la facture ${invoice.number}` : 'cette facture';
  return (
    <section data-slot="card" className="card" aria-labelledby="invoice-stats">
      <div className="card-h">
        <h2 className="h2" id="invoice-stats">
          <ChartColumn className="i" /> Statistiques
        </h2>
        {excluded && <OutOfStatsBadge invoice={invoice} />}
      </div>
      <div className="card-b col gap-2.5">
        {excluded ? (
          <>
            {change.data && (
              <p className="hint">{excludedLabel(change.data.changed_at, change.data.changer?.full_name)}</p>
            )}
            {change.data?.reason && <p className="text-[13.5px]">Motif : {change.data.reason}</p>}
            <Button
              variant="outline"
              className="w-full"
              disabled={toggle.isPending}
              onClick={() => toggle.mutate(false)}
            >
              Remettre dans les stats
            </Button>
          </>
        ) : (
          <>
            <p className="hint">Cette facture compte dans le CA, les marges et la performance.</p>
            <Button variant="outline" className="w-full" onClick={() => setConfirming(true)}>
              Ne pas compter dans les stats
            </Button>
          </>
        )}
      </div>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={`Ne pas compter ${name} dans les stats ?`}
        description={
          <>
            Elle sort du chiffre d’affaires, de la main d’œuvre, de la marge des pièces, de la rentabilité, de
            la performance et du rapport mensuel. Les heures badgées sur son OR ne comptent plus dans le
            rendement du technicien.
            <br />
            La facture reste due par le client et garde sa place dans l’export comptable et la trésorerie. Tu
            peux la remettre à tout moment.
          </>
        }
        confirmLabel="Ne pas compter"
        pending={toggle.isPending}
        onConfirm={() => toggle.mutate(true)}
      >
        <div className="space-y-2">
          <Label htmlFor="stats-reason">Motif (facultatif)</Label>
          <Input
            id="stats-reason"
            maxLength={500}
            placeholder="Ex : facture de formation"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
      </ConfirmDialog>
    </section>
  );
}
