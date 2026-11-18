import { z } from 'zod';
import { isSingleRole } from '@/features/auth/roles';
import { decimalField } from '@/lib/numbers';
import { PASSWORD_MIN_LENGTH } from '@/features/auth/schemas';
import type { CreateAccountInput, Salary } from './types';

export const ROLE_VALUES = [
  'direction',
  'reception',
  'accountant',
  'technician',
  'kiosk',
  'kiosk_signature',
] as const;

/** Couleurs proposées pour le planning (reprises de l'ancienne appli). */
export const TECHNICIAN_COLORS = [
  '#2A6B52',
  '#4750B5',
  '#C98A00',
  '#8B3A9E',
  '#1F6FA6',
  '#B5453A',
  '#5A7D3A',
  '#A6461F',
] as const;

const technicianFields = {
  // Pour un compte technicien, ou un compte bureau qui intervient aussi à l'atelier.
  is_technician: z.boolean(),
  display_name: z.string().trim().max(40, '40 caractères maximum'),
  color: z.string().nullable(),
};

/** Le nom au planning est obligatoire dès qu'il y a une fiche technicien. */
const requireDisplayName = <T extends { is_technician: boolean; display_name: string }>(
  values: T,
  ctx: z.RefinementCtx,
) => {
  if (values.is_technician && values.display_name.length === 0) {
    ctx.addIssue({ code: 'custom', path: ['display_name'], message: 'Indique le nom affiché au planning' });
  }
};

export const createAccountSchema = z
  .object({
    email: z.email({ message: 'Adresse e-mail invalide' }),
    full_name: z.string().trim().min(1, 'Indique le nom').max(80, '80 caractères maximum'),
    role: z.enum(ROLE_VALUES),
    ...technicianFields,
    access: z.enum(['invite', 'password']),
    password: z.string(),
  })
  .superRefine((values, ctx) => {
    requireDisplayName(values, ctx);
    if (values.access === 'password') {
      if (values.password.length < PASSWORD_MIN_LENGTH)
        ctx.addIssue({
          code: 'custom',
          path: ['password'],
          message: `Au moins ${PASSWORD_MIN_LENGTH} caractères`,
        });
      else if (!/[A-Za-z]/.test(values.password) || !/\d/.test(values.password))
        ctx.addIssue({ code: 'custom', path: ['password'], message: 'Au moins une lettre et un chiffre' });
    }
  });
export type CreateAccountValues = z.infer<typeof createAccountSchema>;

export const editAccountSchema = z
  .object({
    full_name: z.string().trim().min(1, 'Indique le nom').max(80, '80 caractères maximum'),
    roles: z.array(z.enum(ROLE_VALUES)).min(1, 'Coche au moins un rôle'),
    /** Vue rétablie à chaque connexion ; « last » : la dernière vue choisie reste. */
    home_role: z.union([z.enum(ROLE_VALUES), z.literal('last')]),
    ...technicianFields,
    exclude_from_planning: z.boolean(),
    rest_group: z.enum(['none', 'A', 'B']),
    work_days: z.array(z.number().int().min(1).max(6)).min(1, 'Coche au moins un jour travaillé'),
    alternance: z.enum(['none', 'A', 'B']),
    clock_required: z.boolean(),
    /** Coût mensuel complet (vide : pas de salaire saisi) et sa date d'effet. */
    salary: decimalField(),
    salary_from: z.string(),
    leave_days_per_month: z
      .number({ message: 'Indique un nombre de jours' })
      .min(0, 'Entre 0 et 10 jours')
      .max(10, 'Entre 0 et 10 jours')
      .refine((days) => Math.abs(Math.round(days * 100) - days * 100) < 1e-6, 'Deux décimales au plus'),
  })
  .superRefine((values, ctx) => {
    requireDisplayName(values, ctx);
    if (values.roles.length > 1 && values.roles.some(isSingleRole))
      ctx.addIssue({
        code: 'custom',
        path: ['roles'],
        message: 'La direction et les bornes ont un seul rôle',
      });
    if (values.salary.trim() !== '' && !/^\d{4}-\d{2}-\d{2}$/.test(values.salary_from))
      ctx.addIssue({ code: 'custom', path: ['salary_from'], message: 'Indique la date d’effet' });
  });
export type EditAccountValues = z.infer<typeof editAccountSchema>;

export const pinSchema = z
  .object({
    pin: z.string().regex(/^\d{4,6}$/, 'De 4 à 6 chiffres'),
    confirmation: z.string(),
  })
  .refine((values) => values.pin === values.confirmation, {
    message: 'Les deux codes ne correspondent pas',
    path: ['confirmation'],
  });
export type PinValues = z.infer<typeof pinSchema>;

/** Les rôles Technicien, Comptable et Réception (qui badgent aussi) impliquent toujours une fiche technicien. */
export const mustBeTechnician = (role: (typeof ROLE_VALUES)[number]) =>
  role === 'technician' || role === 'accountant' || role === 'reception';

/** Comptable et réception : la fiche sert à badger, pas au planning. */
export const badgesOnly = (role: (typeof ROLE_VALUES)[number]) =>
  role === 'accountant' || role === 'reception';

/** Comptes de borne (tablettes de pointage et de signature) : pas de fiche technicien. */
export const isKioskRole = (role: (typeof ROLE_VALUES)[number]) =>
  role === 'kiosk' || role === 'kiosk_signature';

type Role = (typeof ROLE_VALUES)[number];

/** Fiche technicien obligatoire dès qu'un des rôles badge (technicien, comptable, réception). */
export const rolesNeedTechnician = (roles: readonly Role[]) => roles.some(mustBeTechnician);

/** Fiche qui sert seulement à badger : aucun rôle technicien parmi les rôles. */
export const rolesBadgeOnly = (roles: readonly Role[]) =>
  roles.some(badgesOnly) && !roles.includes('technician');

/**
 * Case cochée ou décochée dans la liste des rôles. Direction et bornes restent seules : les cocher
 * remplace les autres rôles, et cocher un autre rôle les retire.
 */
export function toggleRole(roles: readonly Role[], role: Role, checked: boolean): Role[] {
  if (!checked) return roles.filter((value) => value !== role);
  if (isSingleRole(role)) return [role];
  return ROLE_VALUES.filter((value) => value === role || (roles.includes(value) && !isSingleRole(value)));
}

/** Jours de la semaine proposés (ISO), l'atelier est fermé le dimanche. */
export const WORK_DAYS = [
  [1, 'Lun'],
  [2, 'Mar'],
  [3, 'Mer'],
  [4, 'Jeu'],
  [5, 'Ven'],
  [6, 'Sam'],
] as const;

/** Salaire en vigueur à une date (salaires du plus récent au plus ancien). */
export const salaryOn = (salaries: readonly Salary[], date: string) =>
  salaries.find((salary) => salary.starts_on <= date);

/** Valeurs du formulaire -> données envoyées à l'Edge Function. */
export function toCreateAccountInput(values: CreateAccountValues): CreateAccountInput {
  return {
    email: values.email.trim().toLowerCase(),
    full_name: values.full_name.trim(),
    role: values.role,
    technician: values.is_technician
      ? {
          display_name: values.display_name.trim(),
          color: values.color,
          // Réception : hors planning au départ (la direction peut l'y mettre ensuite)
          ...(values.role === 'reception' ? { exclude_from_planning: true } : {}),
        }
      : null,
    ...(values.access === 'password' ? { password: values.password } : {}),
  };
}
