import type { Database } from '@/types/database';

export type AppRole = Database['public']['Enums']['app_role'];
export type Profile = Database['public']['Tables']['profiles']['Row'];

export const ROLE_LABELS: Record<AppRole, string> = {
  direction: 'Direction',
  reception: 'Réception',
  technician: 'Technicien',
  kiosk: 'Borne badgeage',
  kiosk_signature: 'Borne signature',
  accountant: 'Comptable',
};

/** Ce que chaque rôle voit (choix du rôle, bascule de vue). */
export const ROLE_HINTS: Record<AppRole, string> = {
  direction: 'Accès complet, gestion de l’équipe',
  reception: 'OR, planning, devis, factures',
  accountant: 'Devis, factures ; stats et RH en lecture ; badgeage',
  technician: 'Ses OR, fiche de contrôle, badgeage',
  kiosk: 'Tablette de pointage / écran atelier',
  kiosk_signature: 'Tablette de l’accueil : signature des devis et OR par le client',
};

/** Direction et bornes : un seul rôle par compte. */
export const isSingleRole = (role: AppRole) =>
  role === 'direction' || role === 'kiosk' || role === 'kiosk_signature';

/** Bureau = direction + réception (accès au tableau de bord). */
export const isOfficeRole = (role: AppRole) => role === 'direction' || role === 'reception';

/** Pointages et absences : la direction les modifie, le comptable (seul autre à y accéder) les lit. */
export const canEditAttendance = (role: AppRole | undefined) => role !== 'accountant';

/**
 * Fiches clients et véhicules (écrans du bureau et du comptable) : la direction et la réception les
 * créent et les modifient ; le comptable les lit seulement. Rôle actif : un compte comptable et
 * direction, passé en direction, modifie.
 */
export const canEditClients = (role: AppRole | undefined) => role !== 'accountant';

/** Écrans du bureau que le comptable ouvre en lecture : fiches clients et véhicules. */
const ACCOUNTANT_READABLE = [/^\/clients(\/[^/]+)?$/, /^\/vehicules\/[^/]+$/];

/** Le rôle peut-il ouvrir cet écran du bureau (lien cliquable plutôt que simple texte) ? */
export const canOpenOfficePath = (role: AppRole | undefined, path: string) =>
  role !== 'accountant' ||
  (path !== '/clients/nouveau' &&
    path !== '/vehicules/echeances' &&
    ACCOUNTANT_READABLE.some((pattern) => pattern.test(path)));
