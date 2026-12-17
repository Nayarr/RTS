import type { CSSProperties } from 'react';
import { cn } from '@/lib/utils';
import { CATEGORY_META, CLIENT_APPROVAL_META, orderCategory, type RepairOrderStatus } from './constants';

/**
 * Pastille du statut de l'OR (couleur du statut, comme la maquette).
 * `technicianId` : null pour un OR pas encore assigné (affiché « Non assigné »).
 * `quoteSent` : devis parti au client, en attente de sa réponse (« Devis envoyé »).
 * `awaitingApproval` : OR en pause, accord du client demandé pour un travail en plus (« Accord client »).
 */
export function StatusBadge({
  status,
  technicianId,
  quoteSent,
  awaitingApproval,
  className,
}: {
  status: RepairOrderStatus;
  technicianId?: string | null;
  quoteSent?: boolean | null;
  awaitingApproval?: boolean;
  className?: string;
}) {
  const meta = awaitingApproval
    ? CLIENT_APPROVAL_META
    : CATEGORY_META[
        orderCategory({
          status,
          technician_id: technicianId,
          quote_sent: quoteSent,
        })
      ];
  return (
    <span className={cn('badge', className)} style={{ '--c': meta.color } as CSSProperties}>
      {meta.label}
    </span>
  );
}
