import { useState } from 'react';
import { GripVertical, Lock, Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import type { MiscLine } from '@/features/catalogs/api';
import {
  useCreateMiscLine,
  useDeleteMiscLine,
  useMiscLines,
  useReorderMiscLines,
  useUpdateMiscLine,
} from '@/features/catalogs/hooks';
import {
  miscLineFromForm,
  miscLineSchema,
  miscLineToForm,
  type MiscLineValues,
} from '@/features/catalogs/schemas';
import { SortableLines, type LineDrag } from '@/features/documents/SortableLines';
import { formatEuro } from '@/lib/numbers';

/** Poignée, libellé, prix, proposée, actions : mêmes colonnes pour l'en-tête et chaque ligne. */
const GRID = 'grid grid-cols-[28px_minmax(150px,1fr)_110px_80px_130px] items-center gap-3 px-[22px]';

function LineFields({
  values,
  onChange,
  prefix,
  placeholder,
}: {
  values: MiscLineValues;
  onChange: (values: MiscLineValues) => void;
  prefix: string;
  placeholder?: string;
}) {
  return (
    <>
      <input
        className="inp font-semibold"
        aria-label={`${prefix} : libellé`}
        placeholder={placeholder}
        maxLength={120}
        value={values.label}
        onChange={(event) => onChange({ ...values, label: event.target.value })}
      />
      <input
        className="inp num text-right"
        inputMode="decimal"
        aria-label={`${prefix} : prix de vente HT`}
        placeholder="À saisir"
        value={values.unit_price}
        onChange={(event) => onChange({ ...values, unit_price: event.target.value })}
      />
    </>
  );
}

function MiscLineRow({
  line,
  drag: { ref, style, handle, dragging },
  onRemove,
}: {
  line: MiscLine;
  drag: LineDrag;
  onRemove: () => void;
}) {
  const [edited, setEdited] = useState<MiscLineValues | null>(null);
  const update = useUpdateMiscLine();
  const parsed = edited && miscLineSchema.safeParse(edited);
  return (
    <li
      ref={ref}
      style={style}
      aria-label={line.label}
      className={`${GRID} border-b bg-card py-2.5 ${dragging ? 'shadow-(--pop)' : ''}`}
    >
      <button
        type="button"
        className="ibtn sm ghost cursor-grab touch-none"
        aria-label={`Déplacer ${line.label}`}
        {...handle.attributes}
        {...handle.listeners}
      >
        <GripVertical className="i s" />
      </button>
      {line.is_supplies ? (
        <>
          <span className="row gap-2 font-semibold">
            {line.label} <Lock className="i xs text-muted-foreground" aria-hidden />
          </span>
          <span className="num muted text-right">
            {line.default_price === null ? 'À saisir' : formatEuro(line.default_price)}
          </span>
        </>
      ) : (
        <LineFields values={edited ?? miscLineToForm(line)} onChange={setEdited} prefix={line.label} />
      )}
      <Switch
        aria-label={`${line.label} : proposée`}
        checked={line.is_active}
        disabled={update.isPending}
        onCheckedChange={(is_active) => update.mutate({ id: line.id, is_active })}
      />
      <div className="row justify-end gap-1">
        {parsed && (
          <Button
            type="button"
            size="sm"
            disabled={!parsed.success || update.isPending}
            onClick={() =>
              parsed.success &&
              update.mutate(
                { id: line.id, ...miscLineFromForm(parsed.data) },
                { onSuccess: () => setEdited(null) },
              )
            }
          >
            Enregistrer
          </Button>
        )}
        {!line.is_supplies && (
          <button
            type="button"
            className="ibtn sm ghost text-destructive"
            aria-label={`Supprimer ${line.label}`}
            onClick={onRemove}
          >
            <Trash2 className="i s" />
          </button>
        )}
      </div>
    </li>
  );
}

function NewMiscLine() {
  const empty = miscLineToForm(null);
  const [values, setValues] = useState(empty);
  const create = useCreateMiscLine();
  const parsed = miscLineSchema.safeParse(values);
  return (
    <form
      noValidate
      aria-label="Nouvelle ligne"
      className={`${GRID} py-2.5`}
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.success && !create.isPending) {
          create.mutate(miscLineFromForm(parsed.data), { onSuccess: () => setValues(empty) });
        }
      }}
    >
      <span />
      <LineFields
        values={values}
        onChange={setValues}
        prefix="Nouvelle ligne"
        placeholder="Ex : Câblage électrique"
      />
      <span />
      <div className="row justify-end">
        <Button type="submit" size="sm" variant="outline" disabled={!parsed.success || create.isPending}>
          <Plus /> Ajouter
        </Button>
      </div>
    </form>
  );
}

/** Lignes du bouton « Divers » des devis et des factures, tenues à jour par la direction. */
export function MiscLinesPanel() {
  const lines = useMiscLines();
  const reorder = useReorderMiscLines();
  const remove = useDeleteMiscLine();
  const [removing, setRemoving] = useState<MiscLine | null>(null);

  if (lines.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (lines.isError) return <p className="text-destructive">Impossible de charger les lignes « Divers ».</p>;

  return (
    <>
      <section data-slot="card" className="card" aria-labelledby="settings-misc-lines">
        <div className="sec-h">
          <h2 className="h2" id="settings-misc-lines">
            Lignes « Divers »
          </h2>
          <span className="hint">
            Proposées par le bouton « Divers » des devis et des factures en brouillon. Les documents déjà
            faits ne changent pas.
          </span>
        </div>
        <div className="overflow-x-auto">
          <div className="min-w-[600px]">
            <div className={`${GRID} border-b py-2 overline`} aria-hidden>
              <span />
              <span>Libellé</span>
              <span className="text-right">Prix de vente HT</span>
              <span>Proposée</span>
              <span />
            </div>
            <SortableLines lines={lines.data} onReorder={(ids) => reorder.mutate(ids)}>
              {(line, drag) => <MiscLineRow line={line} drag={drag} onRemove={() => setRemoving(line)} />}
            </SortableLines>
            <NewMiscLine />
          </div>
        </div>
      </section>
      <p className="hint">
        « Fournitures et recyclage » garde le prix réglé dans « Devis et factures ». Prix vide : il se saisit
        sur le document.
      </p>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Supprimer « ${removing?.label ?? ''} » ?`}
        description="Elle ne sera plus proposée. Les devis et factures qui l’utilisent la gardent."
        confirmLabel="Supprimer"
        destructive
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing.id, { onSuccess: () => setRemoving(null) })}
      />
    </>
  );
}
