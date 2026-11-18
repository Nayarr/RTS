import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { todayIso } from '@/features/repair-orders/schemas';
import { cn } from '@/lib/utils';
import {
  formatDays,
  LEDGER_LABELS,
  type LeaveBalance,
  type LedgerRow,
  setLeaveBalance,
  useLeaveLedger,
} from './balance';
import { leavePeriod } from './domain';
import { useLeaveMutation } from './hooks';

const balanceSchema = z.object({
  balance: z
    .number({ message: 'Indique le solde en jours' })
    .min(-999, 'Solde invalide')
    .max(999, 'Solde invalide')
    .refine((days) => Math.abs(Math.round(days * 100) - days * 100) < 1e-6, 'Deux décimales au plus'),
  effective_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Indique la date'),
  comment: z.string().max(200, '200 caractères maximum'),
});
type BalanceValues = z.infer<typeof balanceSchema>;

const frenchDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Date d'une ligne : période et heures pour un congé, jour sinon. */
function ledgerDate(row: LedgerRow) {
  if (row.kind === 'leave')
    return leavePeriod(row.on_date, row.ends_on ?? row.on_date, row.start_time, row.end_time).replace(
      / \([\d,]+ [jh]\)$/,
      '',
    );
  return frenchDate(row.on_date);
}

interface LeaveBalanceDialogProps {
  balance: LeaveBalance;
  canEdit: boolean;
  onClose: () => void;
}

/** Solde de congés d'un employé : saisie du solde (direction) et historique (soldes, acquisitions, congés pris). */
export function LeaveBalanceDialog({ balance, canEdit, onClose }: LeaveBalanceDialogProps) {
  const ledger = useLeaveLedger(balance.technician_id);
  const save = useLeaveMutation(
    (values: BalanceValues) => setLeaveBalance({ technician_id: balance.technician_id, ...values }),
    'Solde enregistré',
  );
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<BalanceValues>({
    resolver: zodResolver(balanceSchema),
    defaultValues: { effective_on: todayIso(), comment: '' },
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Congés de {balance.display_name}</DialogTitle>
          <DialogDescription>
            {formatDays(balance.leave_days_per_month)} acquis à la fin de chaque mois (réglable dans la fiche
            de l’employé, Comptes et rôles).
          </DialogDescription>
        </DialogHeader>

        <ul className="grid grid-cols-3 gap-3" aria-label="Solde">
          <li className="card kpi">
            <span className="kpi-l">Solde au jour</span>
            <span className="kpi-v">{formatDays(balance.balance)}</span>
          </li>
          <li className="card kpi">
            <span className="kpi-l">Congés posés à venir</span>
            <span className="kpi-v">{formatDays(balance.upcoming)}</span>
          </li>
          <li className="card kpi">
            <span className="kpi-l">Restant</span>
            <span
              className={cn(
                'kpi-v',
                balance.remaining !== null && balance.remaining < 0 && 'text-destructive',
              )}
            >
              {formatDays(balance.remaining)}
            </span>
          </li>
        </ul>
        {balance.balance === null && (
          <p className="hint">Aucun solde saisi : indique le solde de départ pour lancer le compteur.</p>
        )}

        {canEdit && (
          <form
            aria-label="Saisir le solde"
            noValidate
            className="grid gap-3 rounded-lg border p-4 sm:grid-cols-[7rem_10rem_1fr_auto] sm:items-end"
            onSubmit={handleSubmit((values) =>
              save.mutate(values, {
                onSuccess: () => reset({ balance: Number.NaN, effective_on: todayIso(), comment: '' }),
              }),
            )}
          >
            <FormField
              id="leave-balance"
              label="Solde (jours)"
              type="number"
              inputMode="decimal"
              step="0.01"
              error={errors.balance?.message}
              {...register('balance', { valueAsNumber: true })}
            />
            <FormField
              id="leave-balance-date"
              label="Au soir du"
              type="date"
              error={errors.effective_on?.message}
              {...register('effective_on')}
            />
            <FormField
              id="leave-balance-comment"
              label="Motif"
              placeholder="Solde de départ, correction…"
              error={errors.comment?.message}
              {...register('comment')}
            />
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? 'Enregistrement…' : 'Enregistrer le solde'}
            </Button>
            <p className="hint sm:col-span-4">
              Le compteur repart de ce solde : les congés pris jusqu’à cette date y sont déjà comptés.
            </p>
          </form>
        )}

        <section aria-label="Historique" className="col gap-2">
          <h3 className="h2">Historique</h3>
          {ledger.isPending && <p className="text-muted-foreground">Chargement…</p>}
          {ledger.isError && <p className="text-destructive">Impossible de charger l’historique.</p>}
          {ledger.data && ledger.data.length === 0 && <p className="hint">Aucun mouvement.</p>}
          {ledger.data && ledger.data.length > 0 && (
            <div className="max-h-[45vh] overflow-auto rounded-[7px] border">
              <table className="tbl dense">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Mouvement</th>
                    <th className="r">Jours</th>
                    <th className="r">Solde</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.data.map((row, index) => (
                    <tr key={`${row.kind}-${row.on_date}-${row.leave_id ?? index}`}>
                      <td className="num">{ledgerDate(row)}</td>
                      <td>
                        <span className="c2">
                          <span className="text-[13.5px]! text-foreground!">{LEDGER_LABELS[row.kind]}</span>
                          {(row.comment || row.author) && (
                            <span>
                              {[row.comment, row.author && `par ${row.author}`].filter(Boolean).join(' · ')}
                            </span>
                          )}
                        </span>
                      </td>
                      <td className="r num">
                        {row.kind === 'rate' ? '' : formatDays(row.days, row.kind !== 'balance')}
                      </td>
                      <td
                        className={cn(
                          'r num b',
                          row.balance !== null && row.balance < 0 && 'text-destructive',
                        )}
                      >
                        {row.balance === null ? '' : formatDays(row.balance)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="hint">
            Congés payés validés en jours ouvrables (du lundi au samedi) ; matin ou après-midi : 0,5 j ;
            quelques heures : au prorata de la journée des Réglages.
          </p>
        </section>
      </DialogContent>
    </Dialog>
  );
}
