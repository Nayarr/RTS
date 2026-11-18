import { useEffect } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { decimalText, decimalValue } from '@/lib/numbers';
import { todayIso } from '@/features/repair-orders/schemas';
import { saveSalary, saveTechnician, setTechnicianActive, updateProfile } from './api';
import { useTeamMutation } from './hooks';
import { HomeRoleField, RolesField } from './RolesField';
import {
  editAccountSchema,
  isKioskRole,
  rolesBadgeOnly,
  rolesNeedTechnician,
  salaryOn,
  TECHNICIAN_COLORS,
  WORK_DAYS,
  type EditAccountValues,
} from './schemas';
import { SalaryFields } from './SalaryFields';
import { ScheduleExceptionsField } from './ScheduleExceptionsField';
import { TechnicianFields } from './TechnicianFields';
import type { TeamMember } from './types';

function toFormValues(member: TeamMember): EditAccountValues {
  const technician = member.technician?.is_active ? member.technician : null;
  return {
    full_name: member.full_name,
    roles: member.roles.length > 0 ? member.roles : [member.role],
    home_role: member.home_role ?? 'last',
    is_technician: Boolean(technician),
    display_name: technician?.display_name ?? member.full_name.split(/\s+/)[0] ?? '',
    color: technician?.color ?? TECHNICIAN_COLORS[0],
    exclude_from_planning: technician?.exclude_from_planning ?? false,
    rest_group: technician?.rest_group ?? 'none',
    work_days: technician?.work_days ?? [1, 2, 3, 4, 5, 6],
    alternance:
      technician?.alternance === 'A' || technician?.alternance === 'B' ? technician.alternance : 'none',
    clock_required: technician?.clock_required ?? true,
    salary: decimalText((salaryOn(member.salaries, todayIso()) ?? member.salaries[0])?.monthly_cost),
    // Par défaut au 1er du mois : une augmentation ne change pas les marges des mois passés
    salary_from: `${todayIso().slice(0, 7)}-01`,
    leave_days_per_month: technician?.leave_days_per_month ?? 2.5,
  };
}

/** Enregistre le profil, puis crée / met à jour / retire la fiche technicien. */
async function saveMember({ member, values }: { member: TeamMember; values: EditAccountValues }) {
  await updateProfile(member.id, {
    full_name: values.full_name.trim(),
    roles: values.roles,
    home_role:
      values.home_role === 'last' || !values.roles.includes(values.home_role) ? null : values.home_role,
  });
  if (values.is_technician) {
    await saveTechnician(member.id, member.technician?.id ?? null, {
      display_name: values.display_name.trim(),
      color: values.color,
      exclude_from_planning: values.exclude_from_planning,
      rest_group: values.rest_group === 'none' ? null : values.rest_group,
      work_days: [...values.work_days].sort(),
      alternance: values.alternance === 'none' ? null : values.alternance,
      clock_required: values.clock_required,
      leave_days_per_month: values.leave_days_per_month,
    });
    if (member.technician && !member.technician.is_active)
      await setTechnicianActive(member.technician.id, true);
  } else if (member.technician?.is_active) {
    // La fiche est conservée (historique des OR et des pointages) mais sort du planning.
    await setTechnicianActive(member.technician.id, false);
  }
  const salary = decimalValue(values.salary);
  const initial = toFormValues(member);
  const touched = values.salary !== initial.salary || values.salary_from !== initial.salary_from;
  if (salary !== null && touched && salaryOn(member.salaries, values.salary_from)?.monthly_cost !== salary)
    await saveSalary(member.id, salary, values.salary_from);
}

interface EditAccountDialogProps {
  member: TeamMember | null;
  onOpenChange: (open: boolean) => void;
}

export function EditAccountDialog({ member, onOpenChange }: EditAccountDialogProps) {
  const {
    register,
    control,
    handleSubmit,
    setValue,
    reset,
    formState: { errors },
  } = useForm<EditAccountValues>({ resolver: zodResolver(editAccountSchema) });

  const save = useTeamMutation(saveMember, ({ values }) => `${values.full_name} mis à jour`);

  useEffect(() => {
    if (member) reset(toFormValues(member));
  }, [member, reset]);

  const roles = useWatch({ control, name: 'roles' });
  const isTechnician = useWatch({ control, name: 'is_technician' });
  const kioskOnly = roles?.length === 1 && roles[0] !== undefined && isKioskRole(roles[0]);

  useEffect(() => {
    if (!roles) return;
    if (rolesNeedTechnician(roles)) setValue('is_technician', true);
    // Réception sans fiche ni rôle technicien : fiche créée hors planning (la direction peut la cocher ensuite)
    if (
      roles.includes('reception') &&
      !roles.includes('technician') &&
      member &&
      !member.technician?.is_active
    )
      setValue('exclude_from_planning', true);
  }, [roles, member, setValue]);

  if (!member) return null;

  const onSubmit = handleSubmit((values) =>
    save.mutate({ member, values }, { onSuccess: () => onOpenChange(false) }),
  );

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Modifier le compte</DialogTitle>
          <DialogDescription>{member.email}</DialogDescription>
        </DialogHeader>

        <form id="edit-account" onSubmit={onSubmit} noValidate className="space-y-5">
          <FormField
            id="edit-full_name"
            label="Nom complet"
            error={errors.full_name?.message}
            {...register('full_name')}
          />
          <Controller
            control={control}
            name="roles"
            render={({ field }) => (
              <RolesField value={field.value} onChange={field.onChange} error={errors.roles?.message} />
            )}
          />
          <Controller
            control={control}
            name="home_role"
            render={({ field }) => (
              <HomeRoleField roles={roles ?? []} value={field.value} onChange={field.onChange} />
            )}
          />
          {/* Tablette sans fiche : rien à régler (une ancienne fiche reste modifiable) */}
          {!(kioskOnly && !isTechnician) && (
            <TechnicianFields
              control={control}
              register={register}
              errors={errors}
              isTechnician={isTechnician}
              locked={Boolean(roles) && rolesNeedTechnician(roles)}
              hint={
                roles && rolesBadgeOnly(roles)
                  ? 'Obligatoire : pointe sur la borne avec son code PIN.'
                  : undefined
              }
            />
          )}

          {!kioskOnly && <SalaryFields member={member} register={register} errors={errors} />}

          {isTechnician && (
            <fieldset className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-semibold">Planning</legend>
              <Controller
                control={control}
                name="exclude_from_planning"
                render={({ field }) => (
                  <div className="flex items-center gap-3">
                    <Checkbox
                      id="exclude_from_planning"
                      checked={field.value}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                    <Label htmlFor="exclude_from_planning">Masquer du planning</Label>
                  </div>
                )}
              />
              <Controller
                control={control}
                name="rest_group"
                render={({ field }) => (
                  <div className="space-y-2">
                    <Label htmlFor="rest_group">Repos tournant (un lundi sur deux)</Label>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="rest_group" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Pas de rotation</SelectItem>
                        <SelectItem value="A">Groupe A</SelectItem>
                        <SelectItem value="B">Groupe B</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                )}
              />
            </fieldset>
          )}

          {isTechnician && (
            <fieldset className="space-y-4 rounded-lg border p-4">
              <legend className="px-1 text-sm font-semibold">Jours de présence</legend>
              <Controller
                control={control}
                name="work_days"
                render={({ field }) => (
                  <div className="space-y-2">
                    <Label id="work_days-label">Jours travaillés</Label>
                    <div role="group" aria-labelledby="work_days-label" className="flex flex-wrap gap-3">
                      {WORK_DAYS.map(([day, label]) => (
                        <label key={day} className="flex items-center gap-1.5 text-sm">
                          <Checkbox
                            checked={field.value.includes(day)}
                            onCheckedChange={(checked) =>
                              field.onChange(
                                checked === true
                                  ? [...field.value, day]
                                  : field.value.filter((value) => value !== day),
                              )
                            }
                          />
                          {label}
                        </label>
                      ))}
                    </div>
                    {errors.work_days && <p className="err">{errors.work_days.message}</p>}
                  </div>
                )}
              />
              <Controller
                control={control}
                name="alternance"
                render={({ field }) => (
                  <div className="space-y-2">
                    <Label htmlFor="alternance">Présence</Label>
                    <Select value={field.value} onValueChange={field.onChange}>
                      <SelectTrigger id="alternance" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="none">Toutes les semaines</SelectItem>
                        <SelectItem value="A">Alternant, semaine A</SelectItem>
                        <SelectItem value="B">Alternant, semaine B</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="hint">
                      Semaine A : celle du lundi de référence des repos (carte « Repos tournant »), puis une
                      semaine sur deux.
                    </p>
                  </div>
                )}
              />
              <Controller
                control={control}
                name="clock_required"
                render={({ field }) => (
                  <div className="flex items-start gap-3">
                    <Checkbox
                      id="clock_required"
                      checked={field.value}
                      onCheckedChange={(checked) => field.onChange(checked === true)}
                    />
                    <div className="space-y-1">
                      <Label htmlFor="clock_required">Badge à la borne</Label>
                      <p className="text-xs text-muted-foreground">
                        Décoché : ni absence, ni retard, ni alerte de pointage pour ce compte.
                      </p>
                    </div>
                  </div>
                )}
              />
              <FormField
                id="leave_days_per_month"
                label="Congés acquis par mois (jours)"
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                max={10}
                className="w-28"
                error={errors.leave_days_per_month?.message}
                hint="Ajoutés au solde de congés à la fin de chaque mois (2,5 j par défaut). Le solde se saisit dans Congés et absences."
                {...register('leave_days_per_month', { valueAsNumber: true })}
              />
              {member.technician?.is_active && (
                <ScheduleExceptionsField technicianId={member.technician.id} />
              )}
            </fieldset>
          )}
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Annuler
          </Button>
          <Button type="submit" form="edit-account" disabled={save.isPending}>
            {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
