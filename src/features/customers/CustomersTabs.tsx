import { SectionNav } from '@/components/SectionNav';
import { canOpenOfficePath } from '@/features/auth/roles';
import { useProfile } from '@/features/auth/useProfile';

/** Onglets clients / véhicules / échéances / contrats d'entretien (le comptable : clients seulement). */
export function CustomersTabs({ deadlines }: { deadlines?: number | undefined }) {
  const { data: profile } = useProfile();
  const links = [
    { to: '/clients', label: 'Clients' },
    { to: '/vehicules', label: 'Véhicules' },
    { to: '/vehicules/echeances', label: 'Échéances', count: deadlines },
    { to: '/contrats', label: 'Contrats' },
  ];
  return (
    <SectionNav
      label="Clients et véhicules"
      links={links.filter((link) => canOpenOfficePath(profile?.role, link.to))}
    />
  );
}
