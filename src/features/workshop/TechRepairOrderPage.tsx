import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { ArrowLeft, Lock, MapPin, StickyNote } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useProfile } from '@/features/auth/useProfile';
import { OPEN_STATUSES, VEHICLE_TYPES } from '@/features/repair-orders/constants';
import { useRepairOrder } from '@/features/repair-orders/hooks';
import { StatusBadge } from '@/features/repair-orders/StatusBadge';
import { DiagnosticHelp } from '@/features/knowledge/DiagnosticHelp';
import { DIAGNOSTIC_HELP_ENABLED } from '@/features/knowledge/flags';
import { TaskList } from '@/features/repair-orders/TaskList';
import { fetchLabelScanEnabled, fetchRenewals, markSeen } from './api';
import {
  CT_PHOTO_LABEL,
  ctPhotoRequired,
  finishBlockers,
  renewalKindOfPhoto,
  renewalKinds,
  renewalTexts,
  TAILGATE_PHOTO_LABEL,
  type RenewalKind,
} from './domain';
import { seenKey } from './hooks';
import { ConsumablesSection } from './order/ConsumablesSection';
import { DeadlinesSection } from './order/DeadlinesSection';
import { TechnicalInspectionDialog } from './order/TechnicalInspectionDialog';
import { FinishSection } from './order/FinishSection';
import { InspectionEditor } from './order/InspectionEditor';
import { PartsSection } from './order/PartsSection';
import { InspectionRequiredBanner } from './order/InspectionRequiredBanner';
import { PhotosSection } from './order/PhotosSection';
import { RenewalDialog } from './order/RenewalDialog';
import { TimerSection } from './order/TimerSection';
import { usePhotoCapture } from './order/use-photo-capture';
import { WorkLinesSection } from './order/WorkLinesSection';

const REQUIRED_PHOTOS = ['Face avant', 'Côté gauche', 'Côté droit', 'Arrière', 'Tableau de bord'];

/** Fiche OR du technicien, dans l'ordre de l'ancienne appli : kilométrage et chrono, photos, fiche de contrôle, échéances, travaux, clôture. */
export function TechRepairOrderPage() {
  const { id = '' } = useParams();
  const detail = useRepairOrder(id);
  const { data: profile } = useProfile();
  const queryClient = useQueryClient();
  // Étiquette du hayon photographiée : date lue automatiquement si la direction l'a activé.
  const labelScan = useQuery({
    queryKey: ['label-scan-enabled'],
    queryFn: fetchLabelScanEnabled,
    staleTime: 300_000,
  });
  const [tailgateScan, setTailgateScan] = useState<string | null>(null);
  // Contrôle technique photographié : échéance et VIN lus (même réglage).
  const [ctScan, setCtScan] = useState<string | null>(null);
  // Nouvelle étiquette photographiée après un renouvellement : date à vérifier puis enregistrée.
  const [renewalPhoto, setRenewalPhoto] = useState<{ kind: RenewalKind; fileId: string } | null>(null);
  const renewalsDone = useQuery({ queryKey: ['renewals', id], queryFn: () => fetchRenewals(id) });
  const capture = usePhotoCapture(id, {
    onUploaded: (label, fileId) => {
      const renewal = renewalKindOfPhoto(label);
      if (renewal) setRenewalPhoto({ kind: renewal, fileId });
      if (label === TAILGATE_PHOTO_LABEL && labelScan.data) setTailgateScan(fileId);
      if (label === CT_PHOTO_LABEL && labelScan.data) setCtScan(fileId);
    },
  });

  // Ouverture de l'OR : les badges « Nouveau » / « Modifié » disparaissent.
  const assignmentChangedAt = detail.data?.order.assignment_changed_at;
  useEffect(() => {
    if (!profile || !assignmentChangedAt) return;
    void markSeen(id, profile.id).then(() => queryClient.invalidateQueries({ queryKey: seenKey }));
  }, [id, profile, assignmentChangedAt, queryClient]);

  if (detail.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (detail.isError || !detail.data) {
    return (
      <div className="col items-center gap-4 py-16 text-center">
        <h1 className="title">OR introuvable</h1>
        <p className="sub">Il ne t’est peut-être plus assigné.</p>
        <Button asChild>
          <Link to="/">Retour à mes OR</Link>
        </Button>
      </div>
    );
  }

  const { order, lines, photos, inspection } = detail.data;
  // OR en pause : accord du client demandé pour un travail en plus, plus aucune saisie
  const paused = Boolean(order.awaiting_approval_since) && OPEN_STATUSES.includes(order.status);
  const locked = !OPEN_STATUSES.includes(order.status) || paused;
  // OR venu d'un devis accepté : un travail en plus passe par l'accord du client
  const approval = order.origin_quote_id && !locked ? { photos, capture } : null;
  // Pas de photo du tableau de bord sur une remorque (même règle que la base).
  // Échéances renouvelées par les tâches de l'OR, et celles dont la nouvelle étiquette est enregistrée
  const renewals = renewalKinds(renewalTexts(order.requested_work, lines)).map((kind) => ({
    kind,
    done: renewalsDone.data?.find((renewal) => renewal.kind === kind),
  }));
  const requiredLabels = REQUIRED_PHOTOS.filter(
    (label) => order.vehicle_type !== 'remorque' || label !== 'Tableau de bord',
  );

  return (
    <div className="col gap-3 pb-6">
      {capture.inputs}
      <header className="mbar sticky top-[env(safe-area-inset-top)] z-30 -mx-4 -mt-3.5 print:hidden">
        <div className="row min-w-0 gap-2.5">
          <Link to="/" className="ibtn shrink-0" aria-label="Retour à mes OR">
            <ArrowLeft className="size-[18px]" />
          </Link>
          <div className="col min-w-0 gap-0">
            <h1 className="plate text-xl leading-tight">{order.plate}</h1>
            <span className="hint truncate text-[11.5px]!">
              {[order.number, order.client_name, VEHICLE_TYPES[order.vehicle_type]]
                .filter(Boolean)
                .join(' · ')}
            </span>
          </div>
        </div>
        {/* OR de SAV : un OR comme les autres pour le technicien (ni pastille, ni OR d'origine) */}
        <StatusBadge status={order.status} awaitingApproval={paused} />
      </header>

      {paused && (
        <p className="alert s-blue" role="status">
          <Lock className="i s shrink-0" />
          <span>
            <b>OR en pause : en attente de l’accord du client.</b> Tu as signalé un travail en plus. Le bureau
            envoie le devis complémentaire. Tu seras prévenu dès que le client a répondu.
          </span>
        </p>
      )}

      {locked && !paused && (
        <p className="alert s-grey">
          <Lock className="i s shrink-0" />
          <span>Cet OR est terminé : consultation seulement.</span>
        </p>
      )}

      {order.technician_note && (
        // Consigne du bureau (pas une tâche) : lue avant de commencer
        <p className="alert s-blue" role="note" aria-label="Note du bureau">
          <StickyNote className="i s shrink-0" />
          <span className="whitespace-pre-line">{order.technician_note}</span>
        </p>
      )}

      <section data-slot="card" className="card sec" aria-label="Travaux demandés">
        <TaskList text={order.requested_work} className="text-[14.5px] leading-[1.45]" />
        {order.intervention_type === 'roadside' && order.roadside_address && (
          // Dépannage extérieur : lieu d'intervention, itinéraire dans l'application de cartes du téléphone
          <p className="row wrap mt-3 gap-x-3 gap-y-1 border-t pt-3 text-[14px]">
            <span className="row gap-1.5">
              <MapPin className="i s" /> Dépannage : <b>{order.roadside_address}</b>
            </span>
            <a
              className="ul"
              href={`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(order.roadside_address)}`}
              target="_blank"
              rel="noreferrer"
            >
              Itinéraire
            </a>
          </p>
        )}
      </section>

      {/* Fiche complète exigée par la direction : visible dès le haut de l'OR, sous les tâches */}
      {order.inspection_required === true && (
        <InspectionRequiredBanner inspection={inspection} vehicleType={order.vehicle_type} />
      )}

      <TimerSection order={order} loadedAt={detail.dataUpdatedAt} locked={locked} />
      <PhotosSection
        repairOrderId={order.id}
        photos={photos}
        requiredLabels={requiredLabels}
        capture={capture}
        locked={locked}
        plate={order.plate}
        number={order.number}
      />
      <InspectionEditor
        key={order.id}
        repairOrderId={order.id}
        initial={inspection}
        capture={capture}
        photoLabels={photos.map((photo) => photo.label)}
        locked={locked}
        vehicleId={order.vehicle_id}
        vehicleType={order.vehicle_type}
        tailgateScan={tailgateScan}
        onTailgateScanDone={() => setTailgateScan(null)}
      />
      <ConsumablesSection repairOrderId={order.id} locked={locked} />
      <DeadlinesSection
        repairOrderId={order.id}
        vehicleId={order.vehicle_id}
        locked={locked}
        capture={capture}
        photoLabels={photos.map((photo) => photo.label)}
        ctRequired={ctPhotoRequired(order.vehicle_type)}
        renewals={renewals}
      />
      {/* Comme l'ancienne appli : kilométrage, photos, fiche de contrôle, puis travaux. */}
      {!locked && DIAGNOSTIC_HELP_ENABLED && (
        <div className="row justify-end">
          <DiagnosticHelp repairOrderId={order.id} />
        </div>
      )}
      <WorkLinesSection repairOrderId={order.id} lines={lines} locked={locked} approval={approval} />
      <PartsSection repairOrderId={order.id} lines={lines} locked={locked} />
      {renewalPhoto && (
        <RenewalDialog
          key={renewalPhoto.fileId}
          kind={renewalPhoto.kind}
          fileId={renewalPhoto.fileId}
          repairOrderId={order.id}
          vehicleId={order.vehicle_id}
          done={renewals.find((renewal) => renewal.kind === renewalPhoto.kind)?.done}
          scan={labelScan.data === true}
          onClose={() => setRenewalPhoto(null)}
        />
      )}
      {ctScan && (
        <TechnicalInspectionDialog
          key={ctScan}
          fileId={ctScan}
          repairOrderId={order.id}
          vehicleId={order.vehicle_id}
          plate={order.plate}
          onClose={() => setCtScan(null)}
        />
      )}
      {!locked && (
        <FinishSection
          repairOrderId={order.id}
          blockers={finishBlockers(
            lines,
            inspection,
            photos.map((photo) => photo.label),
            order.inspection_required === true,
            order.vehicle_type,
            // Tant que la liste n'est pas chargée, rien n'est compté comme manquant (la base vérifie)
            renewalsDone.isSuccess
              ? renewals.filter((renewal) => !renewal.done).map((renewal) => renewal.kind)
              : [],
          )}
        />
      )}
    </div>
  );
}
