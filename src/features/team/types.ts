import type { AppRole, Profile } from '@/features/auth/roles';
import type { Database } from '@/types/database';

export type Technician = Database['public']['Tables']['technicians']['Row'];
/** Coût mensuel complet de l'employé, à partir d'une date (direction seulement). */
export type Salary = Pick<
  Database['public']['Tables']['employee_salaries']['Row'],
  'id' | 'monthly_cost' | 'starts_on'
>;
export type RestGroup = Database['public']['Enums']['rest_group'];

/** Un membre de l'équipe : son compte, sa fiche technicien éventuelle et l'état de son PIN. */
export interface TeamMember extends Profile {
  technician: Technician | null;
  pinSetAt: string | null;
  /** Salaires du compte, du plus récent au plus ancien. */
  salaries: Salary[];
}

export interface CreateAccountInput {
  email: string;
  full_name: string;
  role: AppRole;
  technician: { display_name: string; color: string | null; exclude_from_planning?: boolean } | null;
  /** Absent : invitation par e-mail (la personne choisit son mot de passe). */
  password?: string;
}

export interface TechnicianSettings {
  display_name: string;
  color: string | null;
  exclude_from_planning: boolean;
  rest_group: RestGroup | null;
  /** Jours travaillés (ISO : 1 = lundi … 6 = samedi). */
  work_days: number[];
  /** Alternant : présent seulement les semaines A ou B. */
  alternance: 'A' | 'B' | null;
  /** Badge à la borne (sinon ni absence, ni retard, ni alerte). */
  clock_required: boolean;
  /** Jours de congés payés acquis à la fin de chaque mois (2,5 par défaut). */
  leave_days_per_month: number;
}

export type ScheduleException = Database['public']['Tables']['technician_schedule_exceptions']['Row'];
