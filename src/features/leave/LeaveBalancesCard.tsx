import { useState } from 'react';
import { History } from 'lucide-react';
import { initials } from '@/app/nav';
import { cn } from '@/lib/utils';
import { formatDays, type LeaveBalance } from './balance';
import { useLeaveBalances } from './hooks';
import { LeaveBalanceDialog } from './LeaveBalanceDialog';

/** Soldes de congés de l'équipe (direction et comptable), historique au clic. */
export function LeaveBalancesCard({ canEdit }: { canEdit: boolean }) {
  const balances = useLeaveBalances();
  const [openId, setOpenId] = useState<string | null>(null);
  const open: LeaveBalance | undefined = balances.data?.find((row) => row.technician_id === openId);

  return (
    <section data-slot="card" className="card tbl-wrap" aria-label="Soldes de congés">
      <div className="card-h">
        <h2 className="h2">Soldes de congés</h2>
      </div>
      {balances.isPending && <p className="card-b text-muted-foreground">Chargement…</p>}
      {balances.isError && <p className="card-b text-destructive">Impossible de charger les soldes.</p>}
      {balances.data && (
        <div className="overflow-x-auto">
          <table className="tbl">
            <thead>
              <tr>
                <th>Employé</th>
                <th className="r">Acquis par mois</th>
                <th className="r">Solde au jour</th>
                <th className="r">Posés à venir</th>
                <th className="r">Restant</th>
                <th className="w-12">
                  <span className="sr-only">Historique</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {balances.data.map((row) => (
                <tr key={row.technician_id} aria-label={`Solde de ${row.display_name}`}>
                  <td>
                    <span className="who">
                      <span className="av sm">{initials(row.display_name)}</span>
                      <b>{row.display_name}</b>
                    </span>
                  </td>
                  <td className="r num">{formatDays(row.leave_days_per_month)}</td>
                  <td className="r num">
                    {row.balance === null ? <span className="hint">À saisir</span> : formatDays(row.balance)}
                  </td>
                  <td className="r num">{row.upcoming ? formatDays(row.upcoming) : '-'}</td>
                  <td
                    className={cn(
                      'r num b',
                      row.remaining !== null && row.remaining < 0 && 'text-destructive',
                    )}
                  >
                    {formatDays(row.remaining)}
                  </td>
                  <td>
                    <button
                      type="button"
                      className="ibtn sm ghost"
                      aria-label={`Historique de ${row.display_name}`}
                      onClick={() => setOpenId(row.technician_id)}
                    >
                      <History className="i s" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && <LeaveBalanceDialog balance={open} canEdit={canEdit} onClose={() => setOpenId(null)} />}
    </section>
  );
}
