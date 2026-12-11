import { useState } from 'react';
import { Link } from 'react-router';
import { Plus, Trash2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  CONSUMABLE_CATEGORIES,
  removeConsumable,
  saveConsumable,
  updateConsumable,
  type Consumable,
  type ConsumableCategory,
} from '@/features/catalogs/api';
import { consumablesKey, useCatalogMutation, useConsumables } from '@/features/catalogs/hooks';
import { decimalText, parseDecimal } from '@/lib/numbers';

const HINTS: Record<ConsumableCategory, string> = {
  fluid: 'Huiles, liquides, AdBlue… comptés en litres.',
  other: 'Ampoules, fusibles, graisse… L’unité « u » compte des pièces.',
};
const DEFAULT_UNIT: Record<ConsumableCategory, string> = { fluid: 'L', other: 'u' };

interface RowValues {
  name: string;
  unit: string;
  price: string;
}

/** Valeurs prêtes à enregistrer, ou null si la saisie est incomplète (prix vide : 0 €). */
function parseRow({ name, unit, price }: RowValues) {
  const sale = parseDecimal(price);
  if (!name.trim() || name.trim().length > 120 || !unit.trim() || unit.trim().length > 10) return null;
  if (sale !== null && Number.isNaN(sale)) return null;
  return { name: name.trim(), unit: unit.trim(), sale_price: Math.round((sale ?? 0) * 100) / 100 };
}

function RowFields({
  values,
  onChange,
  prefix,
  placeholder,
}: {
  values: RowValues;
  onChange: (values: RowValues) => void;
  prefix: string;
  placeholder?: string;
}) {
  return (
    <>
      <td className="pl-[22px]!">
        <input
          className="inp min-w-48 font-semibold"
          aria-label={`${prefix} : nom`}
          placeholder={placeholder}
          value={values.name}
          onChange={(event) => onChange({ ...values, name: event.target.value })}
        />
      </td>
      <td>
        <input
          className="inp w-16"
          aria-label={`${prefix} : unité`}
          value={values.unit}
          onChange={(event) => onChange({ ...values, unit: event.target.value })}
        />
      </td>
      <td>
        <input
          className="inp num w-20 text-right"
          inputMode="decimal"
          aria-label={`${prefix} : vente HT par unité`}
          placeholder="0"
          value={values.price}
          onChange={(event) => onChange({ ...values, price: event.target.value })}
        />
      </td>
    </>
  );
}

function ProductRow({ product, onRemove }: { product: Consumable; onRemove: () => void }) {
  const saved: RowValues = {
    name: product.name,
    unit: product.unit,
    price: decimalText(product.sale_price),
  };
  const [edited, setEdited] = useState<RowValues | null>(null);
  const values = edited ?? saved;
  const parsed = parseRow(values);
  const update = useCatalogMutation(
    consumablesKey,
    (patch: Parameters<typeof updateConsumable>[1]) => updateConsumable(product.id, patch),
    'Consommable mis à jour',
  );
  return (
    <tr aria-label={product.name}>
      <RowFields values={values} onChange={setEdited} prefix={product.name} />
      <td>
        <Switch
          aria-label={`${product.name} : proposé aux mécanos`}
          checked={product.workshop_visible}
          disabled={update.isPending}
          onCheckedChange={(workshop_visible) => update.mutate({ workshop_visible })}
        />
      </td>
      <td className="pr-[22px]!">
        <div className="row justify-end gap-1">
          {edited && (
            <Button
              type="button"
              size="sm"
              disabled={!parsed || update.isPending}
              onClick={() => parsed && update.mutate(parsed, { onSuccess: () => setEdited(null) })}
            >
              Enregistrer
            </Button>
          )}
          <button
            type="button"
            className="ibtn sm ghost text-destructive"
            aria-label={`Retirer ${product.name}`}
            onClick={onRemove}
          >
            <Trash2 className="i s" />
          </button>
        </div>
      </td>
    </tr>
  );
}

function NewProductRow({ category }: { category: ConsumableCategory }) {
  const empty: RowValues = { name: '', unit: DEFAULT_UNIT[category], price: '' };
  const [values, setValues] = useState(empty);
  const parsed = parseRow(values);
  const add = useCatalogMutation(
    consumablesKey,
    (input: NonNullable<typeof parsed>) =>
      saveConsumable(null, { ...input, category, purchase_price: 0, alert_threshold: null }, null),
    'Consommable ajouté',
  );
  return (
    <tr>
      <RowFields
        values={values}
        onChange={setValues}
        prefix={`Nouveau produit (${CONSUMABLE_CATEGORIES[category]})`}
        placeholder={category === 'fluid' ? 'Ex : Huile 5W30' : 'Ex : Ampoule H7 24 V'}
      />
      <td />
      <td className="pr-[22px]!">
        <div className="row justify-end">
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={!parsed || add.isPending}
            onClick={() => parsed && add.mutate(parsed, { onSuccess: () => setValues(empty) })}
          >
            <Plus /> Ajouter
          </Button>
        </div>
      </td>
    </tr>
  );
}

/** Consommables proposés aux mécanos sur leur OR : deux listes que la direction tient à jour. */
export function ConsumablesPanel() {
  const consumables = useConsumables();
  const [removing, setRemoving] = useState<Consumable | null>(null);
  const remove = useCatalogMutation(
    consumablesKey,
    (product: Consumable) => removeConsumable(product.id),
    (result, product) =>
      result === 'archived'
        ? `${product.name} archivé (déjà utilisé sur des OR)`
        : `${product.name} supprimé`,
  );

  if (consumables.isPending) return <p className="text-muted-foreground">Chargement…</p>;
  if (consumables.isError) return <p className="text-destructive">Impossible de charger les consommables.</p>;

  return (
    <>
      {(Object.keys(CONSUMABLE_CATEGORIES) as ConsumableCategory[]).map((category) => (
        <section
          key={category}
          data-slot="card"
          className="card"
          aria-labelledby={`settings-consumables-${category}`}
        >
          <div className="sec-h">
            <h2 className="h2" id={`settings-consumables-${category}`}>
              {CONSUMABLE_CATEGORIES[category]}
            </h2>
            <span className="hint">
              {HINTS[category]} Les produits cochés sont proposés aux mécanos sur leurs OR. Ils baissent le
              stock et ne sont jamais facturés.
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl min-w-[640px]">
              <thead>
                <tr>
                  <th className="pl-[22px]!">Produit</th>
                  <th>Unité</th>
                  <th>Vente HT</th>
                  <th>Mécanos</th>
                  <th className="pr-[22px]!">
                    <span className="sr-only">Actions</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {consumables.data
                  .filter((product) => product.category === category)
                  .map((product) => (
                    <ProductRow key={product.id} product={product} onRemove={() => setRemoving(product)} />
                  ))}
                <NewProductRow category={category} />
              </tbody>
            </table>
          </div>
        </section>
      ))}
      <p className="hint">
        Prix d’achat, stock et seuils d’alerte :{' '}
        <Link className="ul" to="/stock/consommables">
          Stock › Consommables
        </Link>
        .
      </p>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Retirer ${removing?.name ?? ''} ?`}
        description="Il disparaît aussi du stock. S’il a déjà été utilisé, il est archivé pour garder l’historique. Pour seulement le cacher aux mécanos, décoche « Proposé aux mécanos »."
        confirmLabel="Retirer"
        destructive
        pending={remove.isPending}
        onConfirm={() => removing && remove.mutate(removing, { onSuccess: () => setRemoving(null) })}
      />
    </>
  );
}
