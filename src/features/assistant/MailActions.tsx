import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleCheck, Pin } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { applyMailActions, fetchMailActions, fetchOpenOrders } from './api';
import {
  choicesFor,
  decisionSummary,
  defaultChecked,
  GROUP_PREVIEW,
  isPending,
  MAIL_ACTION_GROUPS,
  type MailAction,
  type MailActionChoice,
  moreLabel,
  needsRo,
} from './mail-actions';

const WHEN = new Intl.DateTimeFormat('fr-FR', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const TIME = new Intl.DateTimeFormat('fr-FR', { hour: '2-digit', minute: '2-digit' });

/** « aujourd'hui à 10:42 », sinon « 12 déc., 10:42 » */
function decidedLabel(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  return date.toDateString() === new Date().toDateString()
    ? `aujourd’hui à ${TIME.format(date)}`
    : `le ${WHEN.format(date)}`;
}

const VEHICLE_TYPES = { pl: 'Poids lourd', vul: 'Utilitaire', remorque: 'Remorque' } as const;

/**
 * Actions proposées par l'agent d'après le mail : cochées par défaut, appliquées seulement au clic
 * (la base revérifie chacune), puis trace de ce qui a été fait et par qui.
 */
export function MailActions({ mailId, readFiles }: { mailId: string; readFiles: string[] }) {
  const actions = useQuery({
    queryKey: ['agent', 'mail-actions', mailId],
    queryFn: () => fetchMailActions(mailId),
  });
  if (!actions.data?.length) return null;
  return isPending(actions.data) ? (
    <ProposedActions key={mailId} mailId={mailId} actions={actions.data} readFiles={readFiles} />
  ) : (
    <DecidedActions actions={actions.data} />
  );
}

function ProposedActions({
  mailId,
  actions,
  readFiles,
}: {
  mailId: string;
  actions: MailAction[];
  readFiles: string[];
}) {
  const queryClient = useQueryClient();
  const [checked, setChecked] = useState(() => defaultChecked(actions));
  const [choices, setChoices] = useState<Record<string, MailActionChoice>>({});
  const proposed = actions.filter((action) => action.status === 'proposed');
  const blocked = actions.filter((action) => action.status === 'blocked');
  const waitingRo = proposed.filter((action) => needsRo(action) && !choices[action.id]?.repair_order_id);
  const unchecked = proposed.filter((action) => !checked.has(action.id) && !waitingRo.includes(action));
  const orders = useQuery({
    queryKey: ['agent', 'open-orders'],
    queryFn: fetchOpenOrders,
    enabled: proposed.some(needsRo),
  });

  const decide = useMutation({
    mutationFn: (ids: string[]) => applyMailActions(mailId, ids, choicesFor(ids, choices)),
    onSuccess: (result) => {
      void queryClient.invalidateQueries({ queryKey: ['agent'] });
      void queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      void queryClient.invalidateQueries({ queryKey: ['clients'] });
      if (result.applied === 0 && result.failed === 0) toast.success('Propositions écartées');
      else if (result.failed)
        toast.warning(`${result.applied} appliquée(s), ${result.failed} non appliquée(s)`);
      else toast.success(result.applied > 1 ? `${result.applied} actions appliquées` : 'Action appliquée');
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Réessaie'),
  });

  const toggle = (id: string, on: boolean) =>
    setChecked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const choose = (id: string, choice: MailActionChoice) => {
    setChoices((current) => ({ ...current, [id]: { ...current[id], ...choice } }));
    if (choice.repair_order_id !== undefined) toggle(id, choice.repair_order_id !== '');
  };

  const selected = proposed.filter((action) => checked.has(action.id)).map((action) => action.id);
  const count = proposed.length;
  return (
    <section className="mail-actions" aria-label="Actions proposées par l’agent">
      <h3 className="mail-actions-h">
        <Pin className="size-4" aria-hidden />
        L’agent propose {count > 1 ? `${count} actions` : '1 action'}
      </h3>
      <p className="hint">
        {readFiles.length ? `Lues dans ${readFiles.join(' et ')}. ` : 'Lues dans le mail. '}
        La base a vérifié chaque ligne ; rien ne change sans ton clic.
      </p>
      {MAIL_ACTION_GROUPS.map((group) => {
        const rows = proposed.filter((action) => action.kind === group.kind);
        return rows.length ? (
          <ActionGroup key={group.kind} label={group.label} more={group.more} rows={rows}>
            {(action) => (
              <ActionRow
                key={action.id}
                action={action}
                checked={checked.has(action.id)}
                disabled={decide.isPending || (needsRo(action) && !choices[action.id]?.repair_order_id)}
                onToggle={(on) => toggle(action.id, on)}
              >
                {action.kind === 'vehicle' && checked.has(action.id) && (
                  <VehicleFields
                    action={action}
                    choice={choices[action.id]}
                    onChange={(c) => choose(action.id, c)}
                  />
                )}
                {needsRo(action) && (
                  <OrderField
                    label={action.kind === 'supplier_invoice' ? 'Ranger dans l’OR' : 'Rattacher à l’OR'}
                    value={choices[action.id]?.repair_order_id ?? ''}
                    orders={orders.data ?? []}
                    onChange={(id) => choose(action.id, { repair_order_id: id })}
                  />
                )}
              </ActionRow>
            )}
          </ActionGroup>
        ) : null;
      })}
      {blocked.length > 0 && (
        <ActionGroup label="Non proposées" more="ligne" rows={blocked}>
          {(action) => (
            <ActionRow key={action.id} action={action} checked={false} disabled onToggle={() => {}} />
          )}
        </ActionGroup>
      )}
      <div className="row flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={decide.isPending || selected.length === 0}
          onClick={() => decide.mutate(selected)}
        >
          Appliquer {selected.length > 1 ? `${selected.length} actions` : `${selected.length} action`}
        </Button>
        <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate([])}>
          Tout écarter
        </Button>
        <span className="hint">
          {[
            unchecked.length ? `${unchecked.length} décochée${unchecked.length > 1 ? 's' : ''}` : '',
            waitingRo.length ? `${waitingRo.length} à compléter` : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </div>
    </section>
  );
}

function ActionGroup({
  label,
  more,
  rows,
  children,
}: {
  label: string;
  more: string;
  rows: MailAction[];
  children: (action: MailAction) => React.ReactNode;
}) {
  const [all, setAll] = useState(false);
  const titleId = useId();
  const shown = all ? rows : rows.slice(0, GROUP_PREVIEW);
  return (
    <div className="mail-actions-group" role="group" aria-labelledby={titleId}>
      <p className="mail-actions-group-h" id={titleId}>
        <b>{label}</b> <span className="muted">· {rows.length}</span>
      </p>
      <ul>{shown.map(children)}</ul>
      {rows.length > shown.length && (
        <button type="button" className="mail-actions-more" onClick={() => setAll(true)}>
          {moreLabel(rows.length - shown.length, more)}
        </button>
      )}
    </div>
  );
}

function ActionRow({
  action,
  checked,
  disabled,
  onToggle,
  children,
}: {
  action: MailAction;
  checked: boolean;
  disabled: boolean;
  onToggle: (on: boolean) => void;
  children?: React.ReactNode;
}) {
  const id = useId();
  const blocked = action.status === 'blocked';
  return (
    <li className={cn('mail-action', blocked && 'blocked')}>
      <label className="mail-action-line" htmlFor={id}>
        <input
          id={id}
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(event) => onToggle(event.target.checked)}
        />
        <span className="mail-action-text">
          <b>{action.title}</b>
          {(blocked ? action.note : action.detail) && (
            <span>{blocked ? lowerFirst(action.note ?? '') : action.detail}</span>
          )}
        </span>
      </label>
      {children}
    </li>
  );
}

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

function VehicleFields({
  action,
  choice,
  onChange,
}: {
  action: MailAction;
  choice: MailActionChoice | undefined;
  onChange: (choice: MailActionChoice) => void;
}) {
  const id = useId();
  const p = action.payload;
  const field = (key: 'plate' | 'brand' | 'model' | 'year', label: string, fallback: string) => (
    <div className="field">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <input
        id={`${id}-${key}`}
        className="inp"
        value={choice?.[key] ?? fallback}
        maxLength={key === 'year' ? 4 : key === 'plate' ? 20 : 60}
        inputMode={key === 'year' ? 'numeric' : undefined}
        onChange={(event) => onChange({ [key]: event.target.value })}
      />
    </div>
  );
  return (
    <div className="mail-action-edit">
      <div className="mail-action-fields">
        {field('plate', 'Plaque', p.plate ?? '')}
        {field('brand', 'Marque', p.brand ?? '')}
        {field('model', 'Modèle', p.model ?? '')}
        <div className="field">
          <label htmlFor={`${id}-type`}>Type</label>
          <select
            id={`${id}-type`}
            className="inp"
            value={choice?.vehicle_type ?? p.vehicle_type ?? 'pl'}
            onChange={(event) => onChange({ vehicle_type: event.target.value as 'pl' | 'vul' | 'remorque' })}
          >
            {Object.entries(VEHICLE_TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </div>
        {field('year', 'Année', p.year ? String(p.year) : '')}
      </div>
      <p className="hint">Modifier ces informations avant de créer le véhicule</p>
    </div>
  );
}

function OrderField({
  label,
  value,
  orders,
  onChange,
}: {
  label: string;
  value: string;
  orders: { id: string; number: string; plate: string | null }[];
  onChange: (id: string) => void;
}) {
  const id = useId();
  return (
    <div className="mail-action-edit">
      <div className="field max-w-60">
        <label htmlFor={id}>{label}</label>
        <select id={id} className="inp" value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">Choisir un OR ouvert…</option>
          {orders.map((order) => (
            <option key={order.id} value={order.id}>
              {order.number}
              {order.plate ? ` · ${order.plate}` : ''}
            </option>
          ))}
        </select>
      </div>
    </div>
  );
}

/** Après validation : ce qui a été fait, par qui, et les actions non appliquées. */
function DecidedActions({ actions }: { actions: MailAction[] }) {
  const [detail, setDetail] = useState(false);
  const decided = actions.filter((action) => action.status !== 'blocked');
  const applied = decided.filter((action) => action.status === 'applied').length;
  const failed = decided.filter((action) => action.status === 'failed');
  const last = decided.reduce<MailAction | null>(
    (latest, action) => (!latest || (action.decided_at ?? '') > (latest.decided_at ?? '') ? action : latest),
    null,
  );
  const who = last?.decider?.full_name ? ` par ${last.decider.full_name}` : '';
  const when = decidedLabel(last?.decided_at ?? null);
  return (
    <section className="mail-actions" aria-label="Actions de l’agent traitées">
      <h3 className="mail-actions-h">
        <CircleCheck className="size-4" aria-hidden />
        {applied
          ? `${applied > 1 ? `${applied} actions appliquées` : '1 action appliquée'}${who}, ${when}`
          : `Propositions écartées${who}, ${when}`}
      </h3>
      <p className="hint">{decisionSummary(actions)}</p>
      {failed.map((action) => (
        <p key={action.id} className="mail-action-failed">
          {action.title} : non appliqué, {lowerFirst(action.note ?? 'erreur inattendue')}.
        </p>
      ))}
      <button
        type="button"
        className="mail-actions-more"
        aria-expanded={detail}
        onClick={() => setDetail(!detail)}
      >
        {detail ? 'Masquer le détail' : 'Voir le détail'}
      </button>
      {detail && (
        <ul className="mail-actions-done">
          {decided.map((action) => (
            <li key={action.id}>
              {action.title}
              <span className="muted">
                {' · '}
                {action.status === 'applied'
                  ? 'appliquée'
                  : action.status === 'failed'
                    ? 'non appliquée'
                    : 'écartée'}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
