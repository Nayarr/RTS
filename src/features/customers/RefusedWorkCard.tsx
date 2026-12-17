import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Ban } from 'lucide-react';
import { formatDate } from '@/features/repair-orders/constants';
import { channelText, fetchVehicleRefusedWork } from '@/features/quotes/complementary';

/**
 * Historique du véhicule : travaux conseillés par l'atelier (devis complémentaire) et refusés par le
 * client, avec qui a répondu, quand et comment. Masquée s'il n'y en a aucun.
 */
export function RefusedWorkCard({ vehicleId }: { vehicleId: string }) {
  const refused = useQuery({
    queryKey: ['vehicles', vehicleId, 'refused-work'],
    queryFn: () => fetchVehicleRefusedWork(vehicleId),
  });
  const list = refused.data ?? [];
  if (list.length === 0) return null;

  return (
    <section data-slot="card" className="card" aria-labelledby="vehicle-refused-work">
      <div className="card-h">
        <h2 className="h2" id="vehicle-refused-work">
          <Ban className="i" /> Travaux conseillés refusés
        </h2>
      </div>
      <ul className="card-b col gap-2.5">
        {list.map((work, index) => (
          <li key={`${work.quote_id}-${index}`} className="row top gap-2.5">
            <span className="tdot s-bad mt-[5px]" />
            <div className="col min-w-0 gap-0">
              <span>{work.description}</span>
              <span className="hint">
                Refusé le {formatDate(work.responded_at)}
                {work.responded_by_name ? ` par ${work.responded_by_name}` : ''}
                {channelText(work.response_channel) ? ` ${channelText(work.response_channel)}` : ''}
                {' · devis '}
                <Link className="link" to={`/devis/${work.quote_id}`}>
                  {work.quote_number}
                </Link>
                {work.repair_order_number && (
                  <>
                    {' · '}
                    <Link className="link" to={`/or/${work.repair_order_id}`}>
                      {work.repair_order_number}
                    </Link>
                  </>
                )}
              </span>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
