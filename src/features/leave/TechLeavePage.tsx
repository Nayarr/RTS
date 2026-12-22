import { PageHeader } from '@/app/PageHeader';
import { useProfile } from '@/features/auth/useProfile';
import { MyLeaveSection } from './MyLeaveSection';

/**
 * « Congés » du technicien (onglet du bas), de la réception et du comptable (menu « Mes congés ») :
 * ses demandes et absences, demi-journées et heures comprises.
 */
export function TechLeavePage() {
  const { data: profile } = useProfile();
  if (profile && profile.role !== 'technician') {
    return (
      <>
        <PageHeader crumbs={[{ label: 'Mes congés' }]} title="Mes congés" />
        <div className="w-full max-w-2xl">
          <MyLeaveSection />
        </div>
      </>
    );
  }
  return (
    <div className="col gap-[11px]">
      <h1 className="title">Congés</h1>
      <MyLeaveSection />
    </div>
  );
}
