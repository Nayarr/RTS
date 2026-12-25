import { PackageX } from 'lucide-react';
import { OfficeLink } from '@/features/auth/OfficeLink';
import { PART_ORDER_META } from '@/features/repair-orders/supplies';
import type { PendingPart } from './api';

/** Brouillon : pièces pas encore « Reçue » sur l'OR, qui empêchent l'émission (refusée aussi par la base). */
export function PendingParts({ parts }: { parts: PendingPart[] }) {
  if (parts.length === 0) return null;

  return (
    <section className="alert s-bad items-start" aria-label="Pièces pas encore reçues">
      <PackageX className="i" />
      <div className="col min-w-0 flex-1 gap-2.5">
        <b>
          {parts.length > 1
            ? `${parts.length} pièces ne sont pas « Reçues » : la facture ne peut pas être émise`
            : 'Une pièce n’est pas « Reçue » : la facture ne peut pas être émise'}
        </b>
        <ul className="col gap-1">
          {parts.map((part) => (
            <li key={part.ro_line_id}>
              {part.description.split('\n')[0]} · {PART_ORDER_META[part.order_status].label} ·{' '}
              <OfficeLink linkClassName="ul" to={`/or/${part.repair_order_id}`}>
                {part.repair_order_number}
              </OfficeLink>
            </li>
          ))}
        </ul>
        <span className="hint">
          Passe-les en « Reçue » dans la carte des pièces de l’OR, puis reviens émettre la facture.
        </span>
      </div>
    </section>
  );
}
