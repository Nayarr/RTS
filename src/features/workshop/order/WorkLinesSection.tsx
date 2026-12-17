import { useState } from 'react';
import { Camera, CheckCircle2, Loader2, Mic, Plus, Send, Square, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import type { RoLine, RoPhoto } from '@/features/repair-orders/api';
import { StoredImage } from '@/features/files/StoredImage';
import { useDictation } from '@/lib/use-dictation';
import { cn } from '@/lib/utils';
import { addLine, deleteLine, requestClientApproval, updateLine, type LinePatch } from '../api';
import {
  isExtinguisherLine,
  parseTimeOption,
  timeOptionLabel,
  timeOptionsFor,
  timeOptionValue,
} from '../domain';
import { useWorkshopMutation } from '../hooks';
import type { PhotoCapture } from './use-photo-capture';

const EDITABLE_TYPES: RoLine['line_type'][] = ['labor', 'text'];

/** Libellé d'un forfait sans le mot « forfait » côté atelier (comme l'ancienne appli), majuscule au début. */
const displayDescription = (line: RoLine) => {
  if (line.line_type !== 'package') return line.description;
  const text = line.description.replace(/forfait\s*/gi, '').trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

/** Photo du défaut d'un travail en plus : son libellé la relie à la tâche. */
const extraWorkPhotoLabel = (line: Pick<RoLine, 'description'>) =>
  `Travail en plus : ${line.description.split('\n')[0]?.trim().slice(0, 80) ?? ''}`;

const timeOf = (iso: string) =>
  new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

/**
 * Travail en plus sur un OR venu d'un devis déjà accepté : photo du défaut obligatoire, puis demande
 * d'accord du client (l'OR passe en pause jusqu'à sa réponse).
 */
function ClientApprovalRequest({
  line,
  repairOrderId,
  photos,
  capture,
}: {
  line: RoLine;
  repairOrderId: string;
  photos: RoPhoto[];
  capture: PhotoCapture;
}) {
  const label = extraWorkPhotoLabel(line);
  const photo = photos.findLast((item) => item.label === label);
  const [confirm, setConfirm] = useState(false);
  const request = useWorkshopMutation(
    repairOrderId,
    (fileId: string) => requestClientApproval(line.id, fileId),
    'Demande envoyée au bureau : OR en pause',
  );
  const uploading = capture.uploadingLabel === label;
  return (
    <div className="col gap-2.5 border-t pt-2.5" aria-label="Accord du client">
      <div className="row items-start gap-2.5">
        <button
          type="button"
          className={cn(
            'grid size-16 shrink-0 place-items-center overflow-hidden rounded-[7px] border text-[11px]',
            photo ? 'relative' : 'border-dashed text-destructive',
          )}
          aria-label={photo ? 'Reprendre la photo du défaut' : 'Photo du défaut'}
          disabled={uploading}
          onClick={() => capture.openCamera(label)}
        >
          {uploading ? (
            <Loader2 className="i animate-spin" />
          ) : photo ? (
            <>
              <StoredImage fileId={photo.file_id} alt="Photo du défaut" className="size-16 object-cover" />
              <CheckCircle2 className="i s absolute right-1 bottom-1 rounded-full bg-white text-primary" />
            </>
          ) : (
            <span className="col items-center gap-0.5">
              <Camera className="i" />
              Photo
            </span>
          )}
        </button>
        <div className="col min-w-0 gap-0.5">
          <b className="text-[13.5px] leading-snug">
            Devis déjà accepté : ce travail en plus demande l’accord du client.
          </b>
          <span className="hint">Photo obligatoire. L’OR passe en pause jusqu’à sa réponse.</span>
        </div>
      </div>
      <Button
        type="button"
        className="w-full border-warning bg-warning text-[#1c1d1f] hover:bg-warning/90"
        disabled={!photo || !line.description.trim() || request.isPending}
        onClick={() => setConfirm(true)}
      >
        <Send /> Demander l’accord du client
      </Button>
      {!photo && <span className="hint">Ajoute la photo pour activer le bouton.</span>}
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Demander l’accord du client ?"
        description={`« ${line.description.split('\n')[0]?.trim()} » part au bureau avec ta photo. Le bureau envoie un devis complémentaire au client. En attendant sa réponse, l’OR est en pause : le chrono s’arrête et tu ne peux plus rien saisir. Tu seras prévenu dès que le client a répondu.`}
        confirmLabel="Demander l’accord"
        pending={request.isPending}
        onConfirm={() => photo && request.mutate(photo.file_id, { onSuccess: () => setConfirm(false) })}
      />
    </div>
  );
}

function LineRow({
  line,
  locked,
  repairOrderId,
  approval,
}: {
  line: RoLine;
  locked: boolean;
  repairOrderId: string;
  /** Demande d'accord du client possible (travail à prévoir d'un OR venu d'un devis). */
  approval?: { photos: RoPhoto[]; capture: PhotoCapture } | null;
}) {
  const update = useWorkshopMutation(repairOrderId, (patch: LinePatch) => updateLine(line.id, patch));
  const remove = useWorkshopMutation(repairOrderId, () => deleteLine(line.id), 'Tâche supprimée');
  const editable = !locked && EDITABLE_TYPES.includes(line.line_type);
  // Travail effectué finalement non fait (forfait compris) : le technicien peut le retirer.
  const removable = editable || (!locked && line.kind === 'done' && line.line_type === 'package');
  // Travail repris du devis accepté : retrait confirmé (il ne sera pas facturé).
  const fromQuote = line.source_quote_line_id !== null;
  const [confirmRemove, setConfirmRemove] = useState(false);
  const time = timeOptionValue(line.estimated_hours, line.estimate_is_minimum);
  // Temps estimé par le technicien, aussi bien pour les travaux effectués que pour ceux à prévoir.
  // Le technicien ne voit ni les forfaits ni les heures facturées au devis.
  const timeLabel = 'Temps estimé';
  const requested = line.approval_requested_at !== null;
  return (
    <li className="col gap-2 rounded-[7px] border p-2">
      <div className="row items-start gap-2">
        <div className="col min-w-0 grow gap-1">
          <Textarea
            aria-label="Description de la tâche"
            rows={1}
            className="field-sizing-content min-h-9 resize-none border-0 bg-transparent px-1.5 py-1.5 text-sm shadow-none focus-visible:ring-0 disabled:opacity-100"
            placeholder="Ex : Remplacement plaquettes"
            defaultValue={displayDescription(line)}
            key={line.description}
            disabled={!editable}
            onBlur={(event) => {
              const description = event.target.value.trim();
              if (description !== line.description) update.mutate({ description });
            }}
          />
        </div>
        <select
          aria-label={timeLabel}
          className="inp h-9! w-auto shrink-0 text-[13px]!"
          disabled={locked}
          value={time}
          onChange={(event) => update.mutate(parseTimeOption(event.target.value))}
        >
          {/* Estimation à l'aveugle : le barème n'est jamais montré au technicien */}
          <option value="">Estimation</option>
          {timeOptionsFor(time, isExtinguisherLine(line.description)).map((option) => (
            <option key={option} value={option}>
              {timeOptionLabel(option)}
            </option>
          ))}
        </select>
        {removable && (
          <button
            type="button"
            className="ibtn sm ghost shrink-0 text-muted-foreground"
            aria-label="Supprimer la tâche"
            disabled={remove.isPending}
            onClick={() => (fromQuote ? setConfirmRemove(true) : remove.mutate(undefined))}
          >
            <Trash2 className="i s" />
          </button>
        )}
        {fromQuote && (
          <ConfirmDialog
            open={confirmRemove}
            onOpenChange={setConfirmRemove}
            title="Retirer ce travail ?"
            description={`« ${displayDescription(line)} » n’a finalement pas été fait : il est retiré de l’OR et ne sera pas facturé. Le bureau le voit dans l’historique.`}
            confirmLabel="Retirer"
            destructive
            pending={remove.isPending}
            onConfirm={() => remove.mutate(undefined, { onSuccess: () => setConfirmRemove(false) })}
          />
        )}
      </div>
      {requested && line.approval_requested_at && (
        <p className="row wrap gap-x-2 gap-y-1 px-1.5">
          <span className="badge" style={{ '--c': '#4750B5' } as React.CSSProperties}>
            Accord demandé
          </span>
          <span className="hint">
            Envoyé au bureau à {timeOf(line.approval_requested_at)}
            {line.approval_photo_file_id ? ' avec 1 photo' : ''}.
          </span>
        </p>
      )}
      {!locked &&
        !requested &&
        approval &&
        line.kind === 'planned' &&
        line.line_type === 'labor' &&
        line.description.trim() !== '' && (
          <ClientApprovalRequest
            line={line}
            repairOrderId={repairOrderId}
            photos={approval.photos}
            capture={approval.capture}
          />
        )}
    </li>
  );
}

function LineGroup({
  title,
  kind,
  lines,
  locked,
  repairOrderId,
  compactAdd = false,
  approval = null,
}: {
  title: string;
  kind: RoLine['kind'];
  lines: RoLine[];
  locked: boolean;
  repairOrderId: string;
  /** Bouton « + » seul (titre long). */
  compactAdd?: boolean;
  approval?: { photos: RoPhoto[]; capture: PhotoCapture } | null;
}) {
  const nextPosition = Math.max(-1, ...lines.map((line) => line.position)) + 1;
  const add = useWorkshopMutation(repairOrderId, (description: string) =>
    addLine(repairOrderId, kind, nextPosition, description),
  );
  // Dictée : la phrase prononcée devient une nouvelle tâche.
  const dictation = useDictation({
    onFinal: (text) => add.mutate(text, { onSuccess: () => toast.success(`Tâche ajoutée : ${text}`) }),
    onError: (message) => toast.error(message),
    beep: true,
  });
  const headingId = `tech-lines-${kind}`;
  return (
    <section data-slot="card" className="card sec" aria-labelledby={headingId}>
      <div className="sec-t">
        <h2 id={headingId}>{title}</h2>
        {!locked && (
          <div className="row shrink-0 gap-1.5">
            {dictation.supported && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className={cn(dictation.listening && 'border-destructive text-destructive')}
                aria-label={dictation.listening ? 'Stop, arrêter la dictée' : 'Parler, dicter une tâche'}
                aria-pressed={dictation.listening}
                onClick={dictation.listening ? dictation.stop : dictation.start}
              >
                {dictation.listening ? <Square className="fill-current" /> : <Mic />}
                {dictation.listening ? 'Stop' : 'Parler'}
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              size="sm"
              aria-label="Ajouter une tâche"
              disabled={add.isPending}
              onClick={() => add.mutate('')}
            >
              <Plus />
              {!compactAdd && 'Ajouter'}
            </Button>
          </div>
        )}
      </div>
      {dictation.listening && (
        <p className="dictating" role="status">
          <span className="dot" aria-hidden />
          {dictation.interim
            ? `« ${dictation.interim} »`
            : dictation.ready
              ? 'Parle maintenant : dis la tâche, puis attends.'
              : 'Ouverture du micro…'}
        </p>
      )}
      {lines.length === 0 ? (
        <p className="hint">Aucune tâche ajoutée pour l’instant.</p>
      ) : (
        <ul className="col gap-2">
          {lines.map((line) => (
            <LineRow
              key={line.id}
              line={line}
              locked={locked}
              repairOrderId={repairOrderId}
              approval={approval}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Lignes du technicien : ni pièces, ni forfaits « devis et facture seulement » (pneus, recyclage…). */
const forWorkshop = (line: RoLine) => line.line_type !== 'part' && line.visibility !== 'quote';

/** Travaux effectués (avec le temps réel passé) et travaux / pièces à prévoir pour le devis. */
export function WorkLinesSection({
  repairOrderId,
  lines,
  locked,
  approval = null,
}: {
  repairOrderId: string;
  lines: RoLine[];
  locked: boolean;
  /** OR venu d'un devis : un travail à prévoir demande l'accord du client (photo, puis pause). */
  approval?: { photos: RoPhoto[]; capture: PhotoCapture } | null;
}) {
  return (
    <>
      <LineGroup
        title="Travaux effectués"
        kind="done"
        lines={lines.filter((line) => line.kind === 'done' && forWorkshop(line))}
        locked={locked}
        repairOrderId={repairOrderId}
      />
      <LineGroup
        title="Pièces / réparations à prévoir (devis)"
        kind="planned"
        lines={lines.filter((line) => line.kind === 'planned' && forWorkshop(line))}
        locked={locked}
        repairOrderId={repairOrderId}
        compactAdd
        approval={approval}
      />
    </>
  );
}
