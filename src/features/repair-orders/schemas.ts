import { z } from 'zod';
import { emptyNewClient, newClientSchema, type NewClientValues } from '@/features/customers/domain';
import type { NewRepairOrderInput } from './api';
import { normalizeKey } from './constants';
import { taskLines } from './tasks';

const time = z.union([z.literal(''), z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Heure invalide')]);

/** Créneau du planning ; `endDate` vide : il finit le même jour. */
interface PlannedSlotFields {
  date: string;
  start: string;
  end: string;
  endDate: string;
}

/**
 * Règles communes d'un créneau : un véhicule peut commencer le soir et finir le lendemain matin,
 * à condition d'indiquer la date de fin. `paths` : noms des champs du formulaire concerné.
 */
export function checkPlannedSlot(
  ctx: z.RefinementCtx,
  { date, start, end, endDate }: PlannedSlotFields,
  paths: { endDate: string; start: string; end: string },
) {
  const addIssue = (path: string, message: string) => ctx.addIssue({ code: 'custom', path: [path], message });
  if (endDate && (!date || endDate < date)) {
    addIssue(paths.endDate, 'La date de fin doit être après la date de début');
    return;
  }
  if (endDate && endDate > date) {
    if (!start) addIssue(paths.start, 'Indique l’heure de début');
    if (!end) addIssue(paths.end, 'Indique l’heure de fin');
    return;
  }
  if (end && start && end <= start) addIssue(paths.end, 'L’heure de fin doit être après le début');
}

const PLANNED_PATHS = { endDate: 'planned_end_date', start: 'planned_start', end: 'planned_end' };

/** Nouvel OR (bureau) : mêmes règles que l'ancienne appli et que la base. */
export const newRepairOrderSchema = z
  .object({
    plate: z.string().refine((value) => normalizeKey(value).length >= 2, 'Indique l’immatriculation'),
    client_name: z.string().trim().max(120),
    // Tâches libres ; vide possible si l'OR a au moins un forfait
    requested_work: z.string().trim().max(2000),
    /** Forfaits du catalogue choisis, dans l'ordre. */
    package_ids: z.array(z.string()),
    technician_note: z.string().trim().max(1000, '1 000 caractères au plus'),
    vehicle_type: z.enum(['pl', 'vul', 'remorque']),
    mileage: z.string().regex(/^\d{0,7}$/, 'Kilométrage en chiffres'),
    planned_date: z.string(),
    planned_start: time,
    planned_end: time,
    planned_end_date: z.string(),
    technician_id: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.package_ids.length === 0 && taskLines(values.requested_work).length === 0) {
      ctx.addIssue({ code: 'custom', path: ['requested_work'], message: 'Indique la tâche à faire' });
    }
    if (values.planned_end && !values.planned_start) {
      ctx.addIssue({ code: 'custom', path: ['planned_start'], message: 'Indique l’heure de début' });
    }
    checkPlannedSlot(
      ctx,
      {
        date: values.planned_date,
        start: values.planned_start,
        end: values.planned_end,
        endDate: values.planned_end_date,
      },
      PLANNED_PATHS,
    );
  });
export type NewRepairOrderValues = z.infer<typeof newRepairOrderSchema>;

export const todayIso = () => {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

export const newRepairOrderDefaults = (): NewRepairOrderValues => ({
  plate: '',
  client_name: '',
  requested_work: '',
  package_ids: [],
  technician_note: '',
  vehicle_type: 'pl',
  mileage: '',
  planned_date: todayIso(),
  planned_start: '',
  planned_end: '',
  planned_end_date: '',
  technician_id: '',
});

export const toNewRepairOrderInput = (
  values: NewRepairOrderValues,
  signatureFileId: string | null,
): NewRepairOrderInput => ({
  plate: values.plate.trim(),
  vehicle_type: values.vehicle_type,
  client_name: values.client_name.trim(),
  // Une tâche par ligne, sans ligne vide
  requested_work: taskLines(values.requested_work).join('\n'),
  package_ids: values.package_ids,
  mileage: values.mileage ? Number(values.mileage) : null,
  technician_id: values.technician_id || null,
  planned_date: values.planned_date || null,
  planned_start: values.planned_start || null,
  planned_end: values.planned_start ? values.planned_end || null : null,
  planned_end_date: values.planned_start ? values.planned_end_date || null : null,
  signature_file_id: signatureFileId,
});

/** Informations modifiables par le bureau sur la fiche OR. */
export const editRepairOrderSchema = z
  .object({
    requested_work: z.string().trim().min(1, 'Indique la tâche à faire').max(2000),
    technician_note: z.string().trim().max(1000, '1 000 caractères au plus'),
    vehicle_type: z.enum(['pl', 'vul', 'remorque']),
    mileage: z.string().regex(/^\d{0,7}$/, 'Kilométrage en chiffres'),
    planned_date: z.string(),
    planned_start: time,
    planned_end: time,
    planned_end_date: z.string(),
    technician_id: z.string(),
    status: z.enum(['assigned', 'in_progress', 'work_done', 'quote_pending', 'to_invoice', 'invoiced']),
  })
  .superRefine((values, ctx) => {
    checkPlannedSlot(
      ctx,
      {
        date: values.planned_date,
        start: values.planned_start,
        end: values.planned_end,
        endDate: values.planned_end_date,
      },
      PLANNED_PATHS,
    );
  });
export type EditRepairOrderValues = z.infer<typeof editRepairOrderSchema>;

/**
 * Client pas encore en base, créé avec l'OR : fiche complète obligatoire (coordonnées pour
 * l'envoi par e-mail, la signature à distance et la facture).
 */
export const orNewClientSchema = newClientSchema.superRefine((values, ctx) => {
  const require = (path: keyof NewClientValues, message: string) =>
    ctx.addIssue({ code: 'custom', path: [path], message });
  if (values.kind === 'individual' && !values.civility) require('civility', 'Choisis la civilité');
  if (values.kind === 'pro' && !values.foreign && !values.siret.trim()) require('siret', 'Indique le SIRET');
  if (!values.phone.trim()) require('phone', 'Indique le téléphone');
  if (!values.email.trim()) require('email', 'Indique l’e-mail');
  if (!values.billing_address.trim()) require('billing_address', 'Indique l’adresse');
});

/**
 * Fiche du nouveau client préremplie avec le nom saisi dans l'OR : raison sociale d'un pro,
 * ou « Prénom Nom » d'un particulier (premier mot = prénom).
 */
export function orNewClientDefaults(kind: 'pro' | 'individual', clientName: string): NewClientValues {
  const name = clientName.trim().replace(/\s+/g, ' ');
  const [first = '', ...rest] = name.split(' ');
  return {
    ...emptyNewClient(kind),
    name: kind === 'pro' ? name : '',
    first_name: kind === 'individual' && rest.length ? first : '',
    last_name: kind === 'individual' ? (rest.length ? rest.join(' ') : first) : '',
  };
}
