import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router';
import { ArrowLeftRight, Check } from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { errorMessage } from '@/lib/error-message';
import { cn } from '@/lib/utils';
import { setActiveRole } from './api';
import { ROLE_HINTS, ROLE_LABELS, type AppRole, type Profile } from './roles';

/** Rôles entre lesquels le compte peut basculer (rien si un seul rôle). */
export const switchableRoles = (profile: Pick<Profile, 'roles'> | null | undefined): AppRole[] =>
  profile && profile.roles.length > 1 ? profile.roles : [];

/** Nom de la vue affiché sous le nom du compte : « Vue réception » quand il en a plusieurs. */
export const viewLabel = (profile: Pick<Profile, 'role' | 'roles'>) =>
  profile.roles.length > 1 ? `Vue ${ROLE_LABELS[profile.role].toLowerCase()}` : ROLE_LABELS[profile.role];

/**
 * Bascule de vue : la base change le rôle actif (droits de la nouvelle vue seulement), puis l'appli
 * repart de l'accueil sans rien garder de la vue précédente.
 */
export function useSwitchRole() {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  return useMutation({
    mutationFn: setActiveRole,
    onSuccess: async (role) => {
      queryClient.clear();
      await navigate('/', { replace: true });
      toast.success(`Vue ${ROLE_LABELS[role].toLowerCase()}`);
    },
    onError: (error) => toast.error(errorMessage(error, 'Changement de vue impossible')),
  });
}

/** Bouton « Changer de vue » et sa liste des rôles du compte. Absent pour un compte à un seul rôle. */
export function RoleSwitch({ profile, className }: { profile: Profile; className?: string }) {
  const roles = switchableRoles(profile);
  const switchRole = useSwitchRole();
  if (roles.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          className={cn('ibtn sm ghost', className)}
          aria-label="Changer de vue"
          title="Changer de vue"
          disabled={switchRole.isPending}
        >
          <ArrowLeftRight className="size-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" side="top" className="w-72">
        <DropdownMenuLabel>Voir l’appli en tant que</DropdownMenuLabel>
        {roles.map((role) => (
          <DropdownMenuItem
            key={role}
            className="items-start justify-between gap-3"
            onSelect={() => role !== profile.role && switchRole.mutate(role)}
          >
            <span className="col items-start gap-0.5">
              <span className="font-medium">{ROLE_LABELS[role]}</span>
              <span className="text-xs text-muted-foreground">{ROLE_HINTS[role]}</span>
            </span>
            {role === profile.role && (
              <Check className="size-4 shrink-0 text-primary" aria-label="Vue actuelle" />
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Bandeau de la vue technicien sur ordinateur, pour revenir à l'autre vue du compte. */
export function TechnicianViewBanner({ profile }: { profile: Profile }) {
  const switchRole = useSwitchRole();
  const other = switchableRoles(profile).find((role) => role !== profile.role);
  if (!other) return null;
  return (
    <div className="alert s-blue hidden items-center justify-between gap-3 lg:flex">
      <span>Vue technicien : tu vois tes OR comme sur le téléphone de l’atelier.</span>
      <button
        type="button"
        className="btn sm"
        disabled={switchRole.isPending}
        onClick={() => switchRole.mutate(other)}
      >
        Revenir en vue {ROLE_LABELS[other].toLowerCase()}
      </button>
    </div>
  );
}
