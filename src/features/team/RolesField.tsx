import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ROLE_HINTS, ROLE_LABELS, type AppRole } from '@/features/auth/roles';
import { ROLE_VALUES, toggleRole } from './schemas';

/** Rôles du compte, en cases à cocher : un compte peut être par exemple réception et technicien. */
export function RolesField({
  value,
  onChange,
  error,
}: {
  value: AppRole[];
  onChange: (roles: AppRole[]) => void;
  error?: string | undefined;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">Rôles</legend>
      <ul className="divide-y rounded-lg border">
        {ROLE_VALUES.map((role) => (
          <li key={role}>
            <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5">
              <Checkbox
                className="mt-0.5"
                checked={value.includes(role)}
                onCheckedChange={(checked) => onChange(toggleRole(value, role, checked === true))}
                aria-describedby={`role-hint-${role}`}
              />
              <span className="col items-start gap-0.5">
                <span className="text-sm font-medium">{ROLE_LABELS[role]}</span>
                <span id={`role-hint-${role}`} className="text-xs text-muted-foreground">
                  {ROLE_HINTS[role]}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <p className="hint">
        Plusieurs rôles : la personne bascule de l’un à l’autre en bas du menu, avec les droits de la vue
        choisie. La direction et les bornes ont un seul rôle.
      </p>
      {error && <p className="err">{error}</p>}
    </fieldset>
  );
}

/** Vue rétablie à chaque connexion d'un compte à plusieurs rôles. */
export function HomeRoleField({
  roles,
  value,
  onChange,
}: {
  roles: AppRole[];
  value: AppRole | 'last';
  onChange: (value: AppRole | 'last') => void;
}) {
  if (roles.length < 2) return null;
  return (
    <div className="space-y-2">
      <Label htmlFor="home_role">Vue à l’ouverture</Label>
      <Select value={value} onValueChange={(next) => onChange(next as AppRole | 'last')}>
        <SelectTrigger id="home_role" className="w-full">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="last">La dernière vue choisie</SelectItem>
          {roles.map((role) => (
            <SelectItem key={role} value={role}>
              {ROLE_LABELS[role]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
