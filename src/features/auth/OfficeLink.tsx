import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { cn } from '@/lib/utils';
import { canOpenOfficePath } from './roles';
import { useProfile } from './useProfile';

/**
 * Lien vers un écran du bureau (OR, client, véhicule) : simple texte pour le comptable quand il n'y a
 * pas accès (il ouvre les fiches clients et véhicules, pas les OR). `linkClassName` : l'apparence
 * réservée au lien (soulignement, survol).
 */
export function OfficeLink({
  to,
  className,
  linkClassName,
  children,
}: {
  to: string;
  className?: string;
  linkClassName?: string;
  children: ReactNode;
}) {
  const { data: profile } = useProfile();
  if (!canOpenOfficePath(profile?.role, to)) return <span className={className}>{children}</span>;
  return (
    <Link to={to} className={cn(className, linkClassName)}>
      {children}
    </Link>
  );
}
