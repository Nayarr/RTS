import { useState, type CSSProperties } from 'react';
import { Link, useNavigate } from 'react-router';
import { Check, FileText, Info, Mail, PauseCircle, PenLine, Phone, Play, X } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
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
import { StoredImage } from '@/features/files/StoredImage';
import type { RepairOrderOverview, RoLine } from '@/features/repair-orders/api';
import { formatDateTime } from '@/features/repair-orders/constants';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import type { QuoteLine, QuoteOverview } from './api';
import {
  createComplementaryQuote,
  recordComplementaryResponse,
  RESPONSE_CHANNELS,
  resumeWithoutClientApproval,
  useComplementaryQuotes,
  type QuoteComplement,
  type ResponseChannel,
} from './complementary';
import { lineNet } from './domain';
import { useQuoteMutation } from './hooks';
import { QuoteStatusBadge } from './QuoteStatusBadge';

const APPROVAL_COLOR = { '--c': '#4750B5' } as CSSProperties;

const firstLine = (text: string) => text.split('\n')[0]?.trim() ?? '';

/**
 * Fiche OR (bureau) : le technicien a signalé un travail en plus, l'OR est en pause.
 * Le bureau prépare le devis complémentaire, ou reprend l'OR sans ce travail.
 */
export function ClientApprovalBanner({ order, lines }: { order: RepairOrderOverview; lines: RoLine[] }) {
  const navigate = useNavigate();
  const [confirmResume, setConfirmResume] = useState(false);
  const complements = useComplementaryQuotes(order.id);
  const requested = lines.filter((line) => line.approval_requested_at);
  const sent = (complements.data ?? []).find((quote) => quote.status === 'sent');
  const prepare = useQuoteMutation(async () => {
    const id = await createComplementaryQuote(order.id);
    await navigate(`/devis/${id}`);
  }, null);
  const resume = useQuoteMutation(
    () => resumeWithoutClientApproval(order.id),
    'OR repris sans ce travail : le technicien est prévenu',
  );
  if (!order.awaiting_approval_since || order.status === 'invoiced') return null;

  return (
    <section
      data-slot="card"
      className="card border-[#4750B5]/40"
      aria-labelledby="ro-client-approval"
      style={APPROVAL_COLOR}
    >
      <div className="card-h">
        <h2 className="h2 row gap-2" id="ro-client-approval">
          <PauseCircle className="i text-[#4750B5]" />
          Accord du client demandé : OR en pause
        </h2>
        <span className="hint">depuis le {formatDateTime(order.awaiting_approval_since)}</span>
      </div>
      <div className="card-b col gap-3">
        <p className="text-[13.5px]">
          {order.technician_name ?? 'Le technicien'} a trouvé un travail en plus. Il ne peut plus rien faire
          sur l’OR tant que le client n’a pas répondu.
        </p>
        <ul className="col gap-2.5">
          {requested.map((line) => (
            <li key={line.id} className="row items-start gap-3 rounded-[7px] border p-2.5">
              {line.approval_photo_file_id && (
                <StoredImage
                  fileId={line.approval_photo_file_id}
                  alt={`Photo : ${firstLine(line.description)}`}
                  className="size-20 shrink-0 rounded-[7px] border object-cover"
                />
              )}
              <div className="col min-w-0 gap-1">
                <b>{firstLine(line.description)}</b>
                {line.description.includes('\n') && (
                  <span className="hint whitespace-pre-line">
                    {line.description.split('\n').slice(1).join('\n')}
                  </span>
                )}
                <span className="row wrap gap-2">
                  <span className="badge" style={APPROVAL_COLOR}>
                    Accord demandé
                  </span>
                  {line.estimated_hours !== null && (
                    <span className="hint">Temps estimé : {line.estimated_hours} h</span>
                  )}
                </span>
              </div>
            </li>
          ))}
        </ul>
        <div className="row wrap gap-2">
          <Button disabled={prepare.isPending} onClick={() => prepare.mutate(undefined)}>
            <FileText />{' '}
            {sent || complements.data?.some((q) => q.status !== 'accepted' && q.status !== 'refused')
              ? 'Reprendre le devis complémentaire'
              : 'Devis complémentaire'}
          </Button>
          <Button
            variant="outline"
            disabled={Boolean(sent) || resume.isPending}
            onClick={() => setConfirmResume(true)}
          >
            <Play /> Reprendre sans ce travail
          </Button>
        </div>
        {sent && (
          <span className="hint">
            Devis {sent.number} envoyé au client : enregistre sa réponse sur le devis pour reprendre l’OR.
          </span>
        )}
      </div>
      <ConfirmDialog
        open={confirmResume}
        onOpenChange={setConfirmResume}
        title="Reprendre l’OR sans ce travail ?"
        description="Le travail en plus reste dans les travaux à prévoir (pour un devis plus tard). Le technicien est prévenu et peut reprendre l’OR."
        confirmLabel="Reprendre l’OR"
        pending={resume.isPending}
        onConfirm={() => resume.mutate(undefined, { onSuccess: () => setConfirmResume(false) })}
      />
    </section>
  );
}

/** Devis complémentaires de l'OR, dans la carte « Devis » de la fiche OR. */
export function ComplementaryQuotesList({ repairOrderId }: { repairOrderId: string }) {
  const complements = useComplementaryQuotes(repairOrderId);
  if (!complements.data?.length) return null;
  return (
    <div className="col gap-1">
      <span className="overline">Devis complémentaires</span>
      <ul>
        {complements.data.map((quote) => (
          <li key={quote.id} className="row between gap-2 border-b py-2 last:border-b-0">
            <Link to={`/devis/${quote.id}`} className="b ul">
              {quote.number ?? 'Devis complémentaire'}
            </Link>
            <QuoteStatusBadge status={quote.status as QuoteOverview['status']} orderCreated={false} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Page du devis complémentaire : rattachement au devis d'origine et à l'OR, photos du technicien. */
export function ComplementaryQuoteNotice({ complement }: { complement: QuoteComplement }) {
  return (
    <div className="col gap-3 border-b px-6 py-4">
      <p className="alert s-blue">
        <Info className="i s shrink-0" />
        <span>
          Complète le devis{' '}
          <Link className="link" to={`/devis/${complement.parentQuoteId}`}>
            {complement.parentNumber ?? 'd’origine'}
          </Link>{' '}
          (déjà accepté). Les travaux acceptés s’ajoutent à l’OR{' '}
          <Link className="link" to={`/or/${complement.repairOrderId}`}>
            {complement.repairOrderNumber ?? ''}
          </Link>{' '}
          en cours, sans nouvel OR.
        </span>
      </p>
      {complement.photoFileIds.length > 0 && (
        <div className="col gap-1.5">
          <span className="overline">Photos du technicien</span>
          <div className="row wrap gap-2">
            {complement.photoFileIds.map((fileId) => (
              <StoredImage
                key={fileId}
                fileId={fileId}
                alt="Photo du défaut"
                className="h-24 w-32 rounded-[7px] border object-cover"
              />
            ))}
          </div>
          <span className="hint">
            Prises par le technicien sur l’OR : à joindre si le client veut voir le défaut.
          </span>
        </div>
      )}
    </div>
  );
}

const CHANNEL_ICONS: Record<ResponseChannel, typeof Phone> = { phone: Phone, email: Mail, paper: PenLine };

const nowLocal = () => {
  const now = new Date();
  now.setMinutes(now.getMinutes() - now.getTimezoneOffset());
  return now.toISOString().slice(0, 16);
};

/** Réponse du client au devis complémentaire, ligne par ligne, tracée (moyen, interlocuteur, date). */
export function ComplementaryResponseDialog({
  quote,
  lines,
  repairOrderNumber,
  onClose,
}: {
  quote: QuoteOverview;
  lines: QuoteLine[];
  repairOrderNumber: string | null;
  onClose: () => void;
}) {
  const priced = lines.filter((line) => line.line_type !== 'text');
  const [channel, setChannel] = useState<ResponseChannel>('phone');
  const [respondedBy, setRespondedBy] = useState('');
  const [respondedAt, setRespondedAt] = useState(nowLocal);
  const [decisions, setDecisions] = useState<Record<string, 'accepted' | 'refused'>>(() =>
    Object.fromEntries(priced.map((line) => [line.id, 'accepted' as const])),
  );
  const save = useQuoteMutation(
    () =>
      recordComplementaryResponse(quote.id, {
        channel,
        respondedBy: respondedBy.trim(),
        respondedAt: new Date(respondedAt).toISOString(),
        decisions,
      }),
    'Réponse du client enregistrée : l’OR sort de pause',
  );
  const refusedCount = Object.values(decisions).filter((decision) => decision === 'refused').length;
  const valid = respondedBy.trim() !== '' && respondedAt !== '';

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Réponse du client</DialogTitle>
          <DialogDescription>
            Devis complémentaire {quote.number ?? ''}
            {repairOrderNumber ? ` · OR ${repairOrderNumber} en pause` : ''}
          </DialogDescription>
        </DialogHeader>
        <fieldset className="col gap-2">
          <legend className="lbl mb-2">Comment le client a répondu</legend>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(RESPONSE_CHANNELS) as ResponseChannel[]).map((key) => {
              const Icon = CHANNEL_ICONS[key];
              return (
                <Button
                  key={key}
                  type="button"
                  variant={channel === key ? 'default' : 'outline'}
                  aria-pressed={channel === key}
                  onClick={() => setChannel(key)}
                >
                  <Icon /> {RESPONSE_CHANNELS[key]}
                </Button>
              );
            })}
          </div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <div className="field">
            <Label htmlFor="complement-responded-by">Qui a répondu</Label>
            <Input
              id="complement-responded-by"
              placeholder="Nom de l’interlocuteur"
              value={respondedBy}
              onChange={(event) => setRespondedBy(event.target.value)}
            />
          </div>
          <div className="field">
            <Label htmlFor="complement-responded-at">Date et heure</Label>
            <Input
              id="complement-responded-at"
              type="datetime-local"
              value={respondedAt}
              onChange={(event) => setRespondedAt(event.target.value)}
            />
          </div>
        </div>
        <fieldset className="col gap-2">
          <legend className="lbl mb-2">Réponse ligne par ligne</legend>
          <ul className="col gap-2">
            {priced.map((line) => (
              <li key={line.id} className="row items-center gap-3 rounded-[7px] border p-2.5">
                <div className="col min-w-0 grow gap-0.5">
                  <span className="text-[13.5px] leading-snug">{firstLine(line.description)}</span>
                  <span className="num hint">{formatEuro(lineNet(line))} HT</span>
                </div>
                <div className="row shrink-0 gap-1.5">
                  {(['accepted', 'refused'] as const).map((decision) => (
                    <Button
                      key={decision}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={decisions[line.id] === decision}
                      className={cn(
                        decisions[line.id] === decision &&
                          (decision === 'accepted'
                            ? 'border-success bg-success/10 text-success'
                            : 'border-destructive bg-destructive/10 text-destructive'),
                      )}
                      onClick={() => setDecisions((current) => ({ ...current, [line.id]: decision }))}
                    >
                      {decision === 'accepted' ? <Check /> : <X />}
                      {decision === 'accepted' ? 'Accepté' : 'Refusé'}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        </fieldset>
        <p className="alert s-blue">
          <Info className="i s shrink-0" />
          <span>
            {repairOrderNumber ? `L’${repairOrderNumber}` : 'L’OR'} sort de pause et le technicien est
            prévenu.
            {refusedCount > 0 &&
              ' Les lignes refusées sont mentionnées sur la facture et dans l’historique du véhicule.'}
          </span>
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button
            disabled={!valid || save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: onClose })}
          >
            Enregistrer la réponse
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
