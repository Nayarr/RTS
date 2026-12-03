import { MessageSquare } from 'lucide-react';
import { TaskList } from '@/features/repair-orders/TaskList';

/** Motifs d'un rendez-vous (en puces dès qu'il y en a plusieurs) et note pour le technicien en encadré. */
export function AppointmentMotifs({
  reason,
  technicianNote,
}: {
  reason: string | null;
  technicianNote?: string | null;
}) {
  const note = technicianNote?.trim();
  return (
    <span className="col gap-1.5">
      {reason?.trim() && <TaskList text={reason} className="muted text-[13px]" />}
      {note && (
        <span
          className="badge s-warn w-fit gap-1.5 text-left whitespace-normal"
          aria-label="Note pour le technicien"
        >
          <MessageSquare className="size-3.5 shrink-0" aria-hidden />
          Note : {note}
        </span>
      )}
    </span>
  );
}
