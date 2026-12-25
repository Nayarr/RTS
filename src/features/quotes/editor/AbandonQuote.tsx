import { useState } from 'react';
import { Archive, RotateCcw } from 'lucide-react';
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
import { useProfile } from '@/features/auth/useProfile';
import type { QuoteOverview } from '../api';
import { ABANDON_REASON_MAX, abandonReasonError, QUOTE_STATUS_META } from '../domain';
import { useAbandonQuote, useRestoreQuote } from '../hooks';

function AbandonQuoteDialog({ quote, onClose }: { quote: QuoteOverview; onClose: () => void }) {
  const [reason, setReason] = useState('');
  const abandon = useAbandonQuote(quote.id);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {quote.number ? `Abandonner le devis ${quote.number} ?` : 'Abandonner ce devis ?'}
          </DialogTitle>
          <DialogDescription>
            Ses lignes, son numéro{quote.status === 'accepted' ? ' et l’accord du client' : ''} sont
            conservés. Il reste dans la liste, filtre « Abandonnés ».
          </DialogDescription>
        </DialogHeader>
        <div className="field">
          <Label htmlFor="abandon-reason">Raison (obligatoire)</Label>
          <Textarea
            id="abandon-reason"
            rows={3}
            maxLength={ABANDON_REASON_MAX}
            placeholder="Ex : le client a vendu le véhicule"
            aria-describedby="abandon-reason-hint"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <span className="hint" id="abandon-reason-hint">
            Le bouton reste bloqué tant que la raison est vide.
          </span>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button
            variant="destructive"
            disabled={Boolean(abandonReasonError(reason)) || abandon.isPending}
            onClick={() => abandon.mutate(reason, { onSuccess: onClose })}
          >
            Abandonner le devis
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Devis numéroté, envoyé ou répondu : il ne se supprime pas, il s'abandonne avec une raison. */
export function AbandonQuoteButton({ quote }: { quote: QuoteOverview }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" className="w-full text-destructive" onClick={() => setOpen(true)}>
        <Archive /> Abandonner le devis
      </Button>
      {open && <AbandonQuoteDialog quote={quote} onClose={() => setOpen(false)} />}
    </>
  );
}

/** Actions d'un devis abandonné : la direction peut revenir en arrière. */
export function AbandonedQuoteActions({ quote }: { quote: QuoteOverview }) {
  const isDirection = useProfile().data?.role === 'direction';
  const restore = useRestoreQuote(quote.id);
  if (!isDirection) return <p className="hint">Abandonné par erreur ? La direction peut le rétablir.</p>;
  return (
    <>
      <Button
        variant="outline"
        className="w-full"
        disabled={restore.isPending}
        onClick={() => restore.mutate(undefined)}
      >
        <RotateCcw /> Rétablir le devis
      </Button>
      <p className="hint">Direction seulement : il redevient « {QUOTE_STATUS_META[quote.status].label} ».</p>
    </>
  );
}
