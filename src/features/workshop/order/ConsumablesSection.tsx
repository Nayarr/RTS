import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { CONSUMABLE_CATEGORIES, type ConsumableCategory } from '@/features/catalogs/api';
import { repairOrderKey } from '@/features/repair-orders/hooks';
import { decimalText, formatQuantity, parseDecimal } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import {
  addConsumable,
  fetchOrderConsumables,
  fetchWorkshopConsumables,
  removeConsumable,
  type ConsumableUse,
  type WorkshopConsumable,
} from '../api';
import { useWorkshopMutation } from '../hooks';

const OTHER = 'other-product';

/** Unité affichée : rien pour des pièces (« 2 »), sinon l'unité du produit (« 4,5 L »). */
const unitSuffix = (unit: string | null) =>
  !unit || /^(u|unités?|pi[eè]ces?|pcs?)$/i.test(unit) ? '' : ` ${unit}`;

/** Choix du produit (liste de la direction, ou écrit à la main) puis de la quantité. */
function AddConsumableDialog({ repairOrderId, onClose }: { repairOrderId: string; onClose: () => void }) {
  const products = useQuery({ queryKey: ['workshop', 'consumables'], queryFn: fetchWorkshopConsumables });
  const [chosen, setChosen] = useState<string | null>(null);
  const [label, setLabel] = useState('');
  const [quantity, setQuantity] = useState('1');
  const add = useWorkshopMutation(
    repairOrderId,
    (use: ConsumableUse) => addConsumable(repairOrderId, use),
    'Consommable noté',
  );

  const product = products.data?.find((item) => item.id === chosen);
  const suffix = unitSuffix(product?.unit ?? null);
  const parsed = parseDecimal(quantity);
  const amount = parsed === null || Number.isNaN(parsed) ? 0 : Math.round(parsed * 100) / 100;
  const ready = amount > 0 && (chosen === OTHER ? label.trim() !== '' : product !== undefined);
  const step = (by: number) => setQuantity(decimalText(Math.max(0, Math.round((amount + by) * 100) / 100)));

  const chip = (value: string, text: string) => (
    <Button
      key={value}
      type="button"
      variant="outline"
      className={cn('h-auto min-h-10 whitespace-normal', chosen === value && 'border-primary text-primary')}
      aria-pressed={chosen === value}
      onClick={() => setChosen(value)}
    >
      {text}
    </Button>
  );

  const group = (category: ConsumableCategory) => {
    const items = (products.data ?? []).filter((item: WorkshopConsumable) => item.category === category);
    // « Autre… » reste proposé même quand la liste n'a pas pu être chargée
    if (items.length === 0 && category === 'fluid') return null;
    return (
      <div className="col gap-2" role="group" aria-label={CONSUMABLE_CATEGORIES[category]}>
        <span className="hint font-semibold">{CONSUMABLE_CATEGORIES[category]}</span>
        <div className="row wrap gap-2">
          {items.map((item) => chip(item.id, item.name))}
          {category === 'other' && chip(OTHER, 'Autre…')}
        </div>
      </div>
    );
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      {/* Sur téléphone : feuille en bas de l'écran, à portée du pouce */}
      <DialogContent className="max-sm:top-auto max-sm:bottom-0 max-sm:max-w-full max-sm:translate-y-0 max-sm:rounded-b-none sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Consommable utilisé</DialogTitle>
          <DialogDescription className="sr-only">
            Choisis le produit puis la quantité utilisée.
          </DialogDescription>
        </DialogHeader>
        <form
          id="tech-consumable-form"
          className="col gap-3.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!ready) return;
            add.mutate(
              chosen === OTHER
                ? { label: label.trim(), quantity: amount }
                : { consumableId: chosen ?? '', quantity: amount },
              { onSuccess: onClose },
            );
          }}
        >
          {products.isPending && <p className="hint">Chargement…</p>}
          {products.isError && <p className="hint">La liste n’a pas pu être chargée : utilise « Autre… ».</p>}
          {group('fluid')}
          {group('other')}
          {chosen === OTHER && (
            <div className="field">
              <Label htmlFor="tech-consumable-label">Produit</Label>
              <Input
                id="tech-consumable-label"
                maxLength={120}
                placeholder="Ex : fusible 10 A"
                value={label}
                onChange={(event) => setLabel(event.target.value)}
              />
            </div>
          )}
          <div className="field">
            <Label htmlFor="tech-consumable-quantity">
              Quantité{suffix === ' L' ? ' en litres' : suffix && ` (${suffix.trim()})`}
            </Label>
            <div className="row gap-2">
              <Button
                type="button"
                variant="outline"
                className="size-12 shrink-0"
                aria-label="Moins"
                disabled={amount <= 1}
                onClick={() => step(-1)}
              >
                <Minus />
              </Button>
              <Input
                id="tech-consumable-quantity"
                inputMode="decimal"
                className="h-12 min-w-0 flex-1 text-center text-xl font-bold"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                className="size-12 shrink-0"
                aria-label="Plus"
                onClick={() => step(1)}
              >
                <Plus />
              </Button>
            </div>
          </div>
        </form>
        <DialogFooter>
          <Button
            type="submit"
            form="tech-consumable-form"
            className="h-12 w-full"
            disabled={!ready || add.isPending}
          >
            {ready ? `Ajouter ${formatQuantity(amount)}${suffix}` : 'Ajouter'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Huile, AdBlue, ampoules… notés par le mécano : le stock baisse, sans jamais le bloquer. */
export function ConsumablesSection({ repairOrderId, locked }: { repairOrderId: string; locked: boolean }) {
  const [adding, setAdding] = useState(false);
  const used = useQuery({
    queryKey: [...repairOrderKey(repairOrderId), 'tech-consumables'],
    queryFn: () => fetchOrderConsumables(repairOrderId),
  });
  const remove = useWorkshopMutation(
    repairOrderId,
    (id: string) => removeConsumable(repairOrderId, id),
    'Consommable retiré',
  );
  const items = used.data ?? [];
  if (locked && items.length === 0) return null;

  return (
    <section data-slot="card" className="card sec" aria-labelledby="tech-consumables">
      <h2 className="sec-t" id="tech-consumables">
        Consommables
      </h2>
      {!locked && (
        <span className="hint">
          Huile, AdBlue, liquides, ampoules… Note ce que tu as utilisé, le stock se met à jour tout seul.
        </span>
      )}
      {items.length > 0 && (
        <ul className="col">
          {items.map((item) => (
            <li key={item.id} className="row gap-2.5 border-b py-1.5 last:border-b-0">
              <span className="min-w-0 flex-1 font-medium">{item.name}</span>
              <b className="num shrink-0">
                {formatQuantity(item.quantity)}
                {unitSuffix(item.unit)}
              </b>
              {!locked && item.is_mine && (
                <button
                  type="button"
                  className="ibtn ghost shrink-0 text-destructive"
                  aria-label={`Retirer ${item.name}`}
                  disabled={remove.isPending}
                  onClick={() => remove.mutate(item.id)}
                >
                  <Trash2 className="size-[18px]" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {!locked && (
        <Button type="button" variant="outline" className="w-full" onClick={() => setAdding(true)}>
          <Plus /> Ajouter un consommable
        </Button>
      )}
      {adding && <AddConsumableDialog repairOrderId={repairOrderId} onClose={() => setAdding(false)} />}
    </section>
  );
}
