import { useQuery } from '@tanstack/react-query';
import { fetchClientFormalNotices, formalNoticesKey } from './formal-notice';
import { FormalNoticeList } from './FormalNoticeList';

/** Fiche client : lettres de mise en demeure gardées (PDF), avec leur envoi en recommandé. */
export function ClientFormalNoticesCard({ clientId, canSend }: { clientId: string; canSend: boolean }) {
  const notices = useQuery({
    queryKey: [...formalNoticesKey, 'client', clientId],
    queryFn: () => fetchClientFormalNotices(clientId),
  });
  if (!notices.data?.length) return null;
  return (
    <section data-slot="card" className="card" aria-labelledby="client-formal-notices">
      <div className="card-h">
        <h2 className="h2" id="client-formal-notices">
          Mises en demeure
        </h2>
        <span className="cnt">{notices.data.length}</span>
      </div>
      <div className="card-b">
        <FormalNoticeList notices={notices.data} canSend={canSend} />
      </div>
    </section>
  );
}
