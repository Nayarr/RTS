import { Trash2 } from 'lucide-react';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { FormField } from '@/components/FormField';
import { formatDate } from '@/features/repair-orders/constants';
import { formatEuro } from '@/lib/numbers';
import { deleteSalary } from './api';
import { useTeam, useTeamMutation } from './hooks';
import type { EditAccountValues } from './schemas';
import type { Salary, TeamMember } from './types';

/** Salaire de l'employé (direction) : coût mensuel, date d'effet, salaires déjà saisis. */
export function SalaryFields({
  member,
  register,
  errors,
}: {
  member: TeamMember;
  register: UseFormRegister<EditAccountValues>;
  errors: FieldErrors<EditAccountValues>;
}) {
  const remove = useTeamMutation((salary: Salary) => deleteSalary(salary.id), 'Salaire supprimé');
  // Liste à jour après une suppression, sans fermer la fenêtre
  const team = useTeam();
  const salaries = (team.data?.find(({ id }) => id === member.id) ?? member).salaries;
  return (
    <fieldset className="space-y-4 rounded-lg border p-4">
      <legend className="px-1 text-sm font-semibold">Salaire</legend>
      <div className="grid grid-cols-2 gap-3.5">
        <FormField
          id="salary"
          label="Coût par mois (€)"
          inputMode="decimal"
          className="num"
          placeholder="Ex : 3500"
          error={errors.salary?.message}
          {...register('salary')}
        />
        <FormField
          id="salary_from"
          type="date"
          label="À partir du"
          error={errors.salary_from?.message}
          {...register('salary_from')}
        />
      </div>
      <p className="hint">
        Coût complet pour l’entreprise, charges comprises. Sert à calculer la marge de l’employé (Pilotage ›
        Performance) ; visible par la direction seulement.
      </p>
      {salaries.length > 0 && (
        <ul aria-label="Salaires enregistrés" className="col gap-1">
          {salaries.map((salary) => (
            <li key={salary.id} className="row between gap-2 text-sm">
              <span>
                <b className="num">{formatEuro(salary.monthly_cost)}</b> à partir du{' '}
                {formatDate(salary.starts_on)}
              </span>
              <button
                type="button"
                className="ibtn sm ghost"
                aria-label={`Supprimer le salaire du ${formatDate(salary.starts_on)}`}
                disabled={remove.isPending}
                onClick={() => remove.mutate(salary)}
              >
                <Trash2 className="i s" />
              </button>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
