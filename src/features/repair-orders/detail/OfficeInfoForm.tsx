import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormField } from '@/components/FormField';
import { SectionCard } from '@/components/SectionCard';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useProfile } from '@/features/auth/useProfile';
import { useAutoSave } from '@/lib/use-auto-save';
import type { TablesUpdate } from '@/types/database';
import { updateRepairOrder, type RepairOrderOverview } from '../api';
import { STATUS_META, STATUS_ORDER, VEHICLE_TYPES } from '../constants';
import { useActiveTechnicians, useRepairOrderMutation } from '../hooks';
import { editRepairOrderSchema, type EditRepairOrderValues } from '../schemas';

const UNASSIGNED = 'none';
const hhmm = (time: string | null) => time?.slice(0, 5) ?? '';

const toForm = (order: RepairOrderOverview): EditRepairOrderValues => ({
  requested_work: order.requested_work,
  technician_note: order.technician_note ?? '',
  vehicle_type: order.vehicle_type,
  mileage: order.mileage === null ? '' : String(order.mileage),
  planned_date: order.planned_date ?? '',
  planned_start: hhmm(order.planned_start),
  planned_end: hhmm(order.planned_end),
  planned_end_date: order.planned_end_date ?? '',
  technician_id: order.technician_id ?? '',
  status: order.status,
});

/** Conversion vers la table (champs modifiés uniquement) : champs vides → null. */
function toPatch({
  mileage,
  planned_date,
  planned_start,
  planned_end,
  planned_end_date,
  technician_id,
  technician_note,
  ...rest
}: Partial<EditRepairOrderValues>) {
  const patch: TablesUpdate<'repair_orders'> = rest;
  if (technician_note !== undefined) patch.technician_note = technician_note.trim() || null;
  if (mileage !== undefined) patch.mileage = mileage ? Number(mileage) : null;
  if (planned_date !== undefined) patch.planned_date = planned_date || null;
  if (planned_start !== undefined) patch.planned_start = planned_start || null;
  if (planned_end !== undefined) patch.planned_end = planned_end || null;
  if (planned_end_date !== undefined) patch.planned_end_date = planned_end_date || null;
  if (technician_id !== undefined) patch.technician_id = technician_id || null;
  return patch;
}

/**
 * Informations de l'OR modifiables par le bureau (tâche, planning, technicien, statut) :
 * chaque modification est enregistrée toute seule, sans bouton.
 */
export function OfficeInfoForm({ order }: { order: RepairOrderOverview }) {
  const technicians = useActiveTechnicians();
  const { data: profile } = useProfile();
  // OR facturé : tout est verrouillé par la facture, sauf le kilométrage que la direction corrige encore
  const invoiced = order.status === 'invoiced';
  const mileageLocked = invoiced && profile?.role !== 'direction';
  const form = useForm<EditRepairOrderValues>({
    resolver: zodResolver(editRepairOrderSchema),
    values: toForm(order),
    // OR relu après un enregistrement : une saisie en cours n'est pas écrasée.
    resetOptions: { keepDirtyValues: true },
  });
  const {
    control,
    register,
    formState: { errors },
  } = form;

  const save = useRepairOrderMutation(
    (changed: Partial<EditRepairOrderValues>) => updateRepairOrder(order.id, toPatch(changed)),
    null, // l'état « Enregistré » s'affiche dans l'en-tête
    { refreshInBackground: true },
  );
  const saveState = useAutoSave(form, (changed) => save.mutateAsync(changed));

  // « Facturé » n'est posé que par l'émission de la facture.
  const statuses = STATUS_ORDER.filter((status) => status !== 'invoiced' || order.status === 'invoiced');

  return (
    <SectionCard
      id="repair-order-info"
      title="Informations OR"
      description="L’atelier voit les changements immédiatement."
      autoSave={saveState}
      compact
    >
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,2fr)]">
        <div className="col gap-3">
          <div className="field">
            <Label htmlFor="edit-technician_note">Note pour le technicien</Label>
            <Textarea
              id="edit-technician_note"
              rows={2}
              disabled={invoiced}
              placeholder="Consigne affichée en haut de sa fiche (pas une tâche)"
              aria-invalid={errors.technician_note ? true : undefined}
              {...register('technician_note')}
            />
            {errors.technician_note && <p className="err">{errors.technician_note.message}</p>}
          </div>
          <div className="field">
            <Label htmlFor="edit-requested_work">Tâche à faire</Label>
            <Textarea
              id="edit-requested_work"
              rows={5}
              disabled={invoiced}
              aria-invalid={errors.requested_work ? true : undefined}
              {...register('requested_work')}
            />
            {errors.requested_work && <p className="err">{errors.requested_work.message}</p>}
            {order.customer_signature_file_id && !invoiced && (
              <p className="hint">OR signé : si tu changes les travaux, le client devra signer de nouveau.</p>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Controller
            control={control}
            name="status"
            render={({ field }) => (
              <div className="field">
                <Label htmlFor="edit-status">Statut</Label>
                <Select
                  value={field.value}
                  onValueChange={field.onChange}
                  disabled={order.status === 'invoiced'}
                >
                  <SelectTrigger id="edit-status" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {statuses.map((status) => (
                      <SelectItem key={status} value={status}>
                        {STATUS_META[status].label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          />
          <Controller
            control={control}
            name="technician_id"
            render={({ field }) => (
              <div className="field">
                <Label htmlFor="edit-technician">Technicien assigné</Label>
                <Select
                  value={field.value || UNASSIGNED}
                  onValueChange={(value) => field.onChange(value === UNASSIGNED ? '' : value)}
                  disabled={invoiced}
                >
                  <SelectTrigger id="edit-technician" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={UNASSIGNED}>Non assigné</SelectItem>
                    {(technicians.data ?? []).map((technician) => (
                      <SelectItem key={technician.id} value={technician.id}>
                        {technician.display_name}
                      </SelectItem>
                    ))}
                    {/* Technicien désactivé depuis : reste affiché tant qu'il est assigné. */}
                    {order.technician_id &&
                      !technicians.data?.some((technician) => technician.id === order.technician_id) && (
                        <SelectItem value={order.technician_id}>
                          {order.technician_name ?? 'Ancien technicien'}
                        </SelectItem>
                      )}
                  </SelectContent>
                </Select>
              </div>
            )}
          />
          <Controller
            control={control}
            name="vehicle_type"
            render={({ field }) => (
              <div className="field">
                <Label htmlFor="edit-vehicle_type">Type de véhicule</Label>
                <Select value={field.value} onValueChange={field.onChange} disabled={invoiced}>
                  <SelectTrigger id="edit-vehicle_type" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {Object.entries(VEHICLE_TYPES).map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          />
          <FormField
            id="edit-mileage"
            label="Kilométrage"
            inputMode="numeric"
            className="num"
            disabled={mileageLocked}
            hint={
              invoiced
                ? 'OR facturé : seul le kilométrage se corrige encore (la facture émise garde le sien).'
                : 'Erreur du technicien : corrige-le ici, c’est noté dans l’historique.'
            }
            error={errors.mileage?.message}
            {...register('mileage')}
          />
          <FormField
            id="edit-planned_date"
            label="Date de début"
            type="date"
            disabled={invoiced}
            {...register('planned_date')}
          />
          <FormField
            id="edit-planned_start"
            label="Heure de début"
            type="time"
            disabled={invoiced}
            error={errors.planned_start?.message}
            {...register('planned_start')}
          />
          <FormField
            id="edit-planned_end_date"
            label="Date de fin"
            type="date"
            disabled={invoiced}
            error={errors.planned_end_date?.message}
            {...register('planned_end_date')}
          />
          <FormField
            id="edit-planned_end"
            label="Heure de fin"
            type="time"
            disabled={invoiced}
            error={errors.planned_end?.message}
            {...register('planned_end')}
          />
          <p className="hint col-span-full">Date de fin : seulement si l’OR finit un autre jour.</p>
        </div>
      </div>
    </SectionCard>
  );
}
