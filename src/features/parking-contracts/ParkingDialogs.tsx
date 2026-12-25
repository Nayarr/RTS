import { useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { todayIso } from '@/features/repair-orders/schemas';
import { useSettings } from '@/features/settings/hooks';
import { stopParkingContract, updateParkingContract, type ParkingContract } from './api';
import { frDate, NOTICE_DAYS, suggestedEnd } from './domain';
import { useParkingMutation } from './hooks';
import { parseLines, toDraft } from './lines';
import { LinesEditor } from './LinesEditor';
import { termsFor } from './terms-input';

/** Arrêt du contrat : dernier jour (fin de période proposée) et motif facultatif. */
export function StopDialog({ contract, onClose }: { contract: ParkingContract; onClose: () => void }) {
  const today = todayIso();
  const [endOn, setEndOn] = useState(() => suggestedEnd(contract, today));
  const [reason, setReason] = useState('');
  const upcoming = contract.start_date > today;
  const individual = contract.client_kind === 'individual';
  const stop = useParkingMutation(
    () => stopParkingContract(contract.id, endOn, reason),
    upcoming ? 'Contrat annulé' : 'Fin du contrat enregistrée',
  );
  return (
    <ConfirmDialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`${upcoming ? 'Annuler' : 'Arrêter'} le contrat ${contract.number} ?`}
      description={
        upcoming
          ? 'La location n’a pas commencé : aucune facture ne sera préparée.'
          : individual
            ? 'Le dernier mois est facturé au nombre de jours : le brouillon en cours est ajusté. Si la facture est déjà validée, rembourse les jours non utilisés par un avoir.'
            : `Le mois commencé reste dû, puis plus aucune facture. Préavis prévu au contrat : ${NOTICE_DAYS} jours avant l’échéance.`
      }
      confirmLabel={upcoming ? 'Annuler le contrat' : 'Arrêter le contrat'}
      cancelLabel="Retour"
      destructive
      pending={stop.isPending || !endOn}
      onConfirm={() => stop.mutate(undefined, { onSuccess: onClose })}
    >
      <div className="col gap-3.5">
        {!upcoming && (
          <FormField
            id="parking-end"
            label="Fin du contrat (dernier jour)"
            type="date"
            min={today}
            max={
              contract.duration_months !== null && !contract.end_on
                ? (contract.end_date ?? undefined)
                : undefined
            }
            value={endOn}
            onChange={(event) => setEndOn(event.target.value)}
          />
        )}
        <FormField
          id="parking-end-reason"
          label="Motif (facultatif)"
          maxLength={200}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
    </ConfirmDialog>
  );
}

/** Places et prix : appliqués dès la prochaine facture ; contrat déjà signé : avenant à faire signer. */
export function EditPlacesDialog({ contract, onClose }: { contract: ParkingContract; onClose: () => void }) {
  const settings = useSettings();
  const company = settings.data?.company;
  const [lines, setLines] = useState(() => contract.lines.map(toDraft));
  const [vehicles, setVehicles] = useState(contract.vehicles ?? '');
  const parsed = parseLines(lines);
  const amends = contract.signed_at !== null;
  const save = useParkingMutation(
    async () => {
      if (!company || !parsed) throw new Error('Complète les places et les prix');
      await updateParkingContract(contract.id, {
        vehicles,
        lines: parsed,
        terms: termsFor(company, {
          individual: contract.client_kind === 'individual',
          duration_months: contract.duration_months,
          deposit: contract.deposit,
        }),
      });
    },
    amends ? 'Avenant créé : envoie-le au client à signer' : 'Places enregistrées',
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-[760px]">
        <DialogHeader>
          <DialogTitle>Modifier les places</DialogTitle>
          <DialogDescription>
            {contract.next_invoice_on
              ? `Appliqué à partir de la prochaine facture, le ${frDate(contract.next_invoice_on)}. `
              : 'Toutes les factures de ce contrat sont déjà préparées : la modification ne changera pas leur montant. '}
            {amends &&
              'Le contrat signé est conservé ; un avenant est créé, à faire signer au client. Son accord est nécessaire pour changer le prix.'}
          </DialogDescription>
        </DialogHeader>
        <LinesEditor lines={lines} onChange={setLines} />
        <FormField
          id="parking-edit-vehicles"
          label="Véhicules autorisés (facultatif)"
          maxLength={300}
          value={vehicles}
          onChange={(event) => setVehicles(event.target.value)}
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button
            disabled={!parsed || !company || save.isPending}
            onClick={() => save.mutate(undefined, { onSuccess: onClose })}
          >
            Enregistrer
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
