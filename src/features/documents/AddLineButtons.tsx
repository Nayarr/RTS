import { useMemo, useRef, useState } from 'react';
import { useForm, useWatch, type UseFormReturn } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CircleDot, Clock, Package, Plus, Type, Wrench } from 'lucide-react';
import { z } from 'zod';
import { FormField } from '@/components/FormField';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { toast } from 'sonner';
import {
  ensureSupplier,
  fetchPart,
  savePartSalePrice,
  type Part,
  type PartFigures,
  type PartReference,
} from '@/features/catalogs/api';
import { Checkbox } from '@/components/ui/checkbox';
import { PartHistory, type PriceChoice } from '@/features/catalogs/PartHistory';
import { refKey } from '@/features/catalogs/part-groups';
import { marginPercent, saleFromMargin } from '@/lib/margin';
import { PartFields } from '@/features/catalogs/PartFields';
import {
  partFromForm,
  partLinePatch,
  partLineSchema,
  partToForm,
  type PartLineValues,
  type PartValues,
} from '@/features/catalogs/schemas';
import { Label } from '@/components/ui/label';
import { errorMessage } from '@/lib/error-message';
import { decimalField, decimalText, decimalValue, formatEuro } from '@/lib/numbers';
import { useLaborRates, useServicePackages } from './hooks';
import { MiscLinesMenu } from './MiscLinesMenu';
import {
  laborRateKey,
  packagesFor,
  type EditableLine,
  type LaborCategory,
  type NewLine,
  type ServicePackage,
  type VehicleType,
} from './lines';
import { PartSuggestions } from '@/features/catalogs/PartSuggestions';
import { useQueryClient } from '@tanstack/react-query';
import { partsKey, usePart, usePartFigures, usePartReferences } from '@/features/catalogs/hooks';
import { TirePickDialog } from '@/features/tires/TirePickDialog';

type Dialogs = 'labor' | 'package' | 'part' | 'tires' | null;

const laborSchema = z.object({
  description: z.string().trim().min(1, 'Indique la prestation').max(500),
  rate: decimalField({ required: true }),
  hours: decimalField({ required: true, positive: true }),
});
type LaborValues = z.infer<typeof laborSchema>;

/** Choix « taux du client » dans la liste des taux (taux propre à sa fiche). */
const CLIENT_RATE = 'client';

/**
 * Main d'œuvre : taux des réglages au choix (poids lourds, utilitaires, tôlerie…), celui du
 * véhicule (ou le taux propre au client) proposé d'abord, modifiable pour la ligne.
 */
function LaborDialog({
  rate,
  vehicleType,
  onAdd,
  onClose,
}: {
  rate: number;
  vehicleType: VehicleType;
  onAdd: (values: {
    description: string;
    hours: number;
    rate: number;
    category: LaborCategory;
    rateId: string | null;
  }) => void;
  onClose: () => void;
}) {
  const rates = useLaborRates().data ?? [];
  const standard = rates.find((item) => item.category === vehicleType);
  // Taux de la fiche client, différent du taux du type de véhicule
  const clientRate = standard !== undefined && standard.hourly_rate !== rate;
  const [picked, setPicked] = useState('');
  const choice = picked || (clientRate ? CLIENT_RATE : vehicleType);
  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors },
  } = useForm<LaborValues>({
    resolver: zodResolver(laborSchema),
    defaultValues: { description: '', rate: decimalText(rate), hours: '' },
  });

  const pick = (value: string) => {
    setPicked(value);
    const item = rates.find((candidate) => laborRateKey(candidate) === value);
    setValue('rate', decimalText(value === CLIENT_RATE ? rate : (item?.hourly_rate ?? rate)), {
      shouldValidate: true,
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Main d’œuvre</DialogTitle>
          <DialogDescription>
            Choisis le taux horaire : celui du véhicule est proposé, les taux se règlent dans Paramètres.
          </DialogDescription>
        </DialogHeader>
        <form
          id="labor-form"
          noValidate
          className="space-y-4"
          onSubmit={handleSubmit((values) => {
            const item = rates.find((candidate) => laborRateKey(candidate) === choice);
            onAdd({
              description: values.description.trim(),
              hours: decimalValue(values.hours) ?? 0,
              rate: decimalValue(values.rate) ?? 0,
              // Type ajouté par la direction : catégorie du véhicule, prix du type choisi, et le type
              // gardé sur la ligne pour son CA dans les statistiques
              category: item?.category ?? vehicleType,
              rateId: item && item.category === null ? item.id : null,
            });
          })}
        >
          <FormField
            id="labor-description"
            label="Prestation"
            placeholder="Ex : Remplacement disques et plaquettes avant"
            error={errors.description?.message}
            {...register('description')}
          />
          <div className="field">
            <Label htmlFor="labor-category">Taux horaire</Label>
            <select
              id="labor-category"
              className="inp"
              value={choice}
              onChange={(event) => pick(event.target.value)}
            >
              {clientRate && <option value={CLIENT_RATE}>Taux du client · {formatEuro(rate)} HT / h</option>}
              {rates.map((item) => (
                <option key={item.id} value={laborRateKey(item)}>
                  {item.label} · {formatEuro(item.hourly_rate)} HT / h
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3.5">
            <FormField
              id="labor-rate"
              label="Taux HT (€/h)"
              inputMode="decimal"
              className="num"
              error={errors.rate?.message}
              {...register('rate')}
            />
            <FormField
              id="labor-hours"
              label="Temps (heures)"
              inputMode="decimal"
              placeholder="Ex : 2,5"
              error={errors.hours?.message}
              {...register('hours')}
            />
          </div>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="labor-form">
            Ajouter
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Forfaits du catalogue pour ce type de véhicule (devis, OR, création d'OR). */
export function PackageDialog({
  vehicleType,
  onAdd,
  onClose,
  filter,
}: {
  vehicleType: VehicleType;
  onAdd: (item: ServicePackage) => void;
  onClose: () => void;
  /** Forfaits proposés en plus du type de véhicule (création d'OR : prix connu, pas déjà choisi). */
  filter?: (item: ServicePackage) => boolean;
}) {
  const packages = useServicePackages();
  const list = packagesFor(packages.data ?? [], vehicleType).filter((item) => filter?.(item) ?? true);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Insérer un forfait</DialogTitle>
          <DialogDescription>Forfaits applicables à ce type de véhicule.</DialogDescription>
        </DialogHeader>
        {packages.isSuccess && list.length === 0 && (
          <p className="text-sm text-muted-foreground">Aucun forfait défini pour ce type de véhicule.</p>
        )}
        <ul className="divide-y rounded-md border">
          {list.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted"
                onClick={() => onAdd(item)}
              >
                <span>
                  <span className="font-medium">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    Barème {String(item.standard_hours).replace('.', ',')} h
                  </span>
                </span>
                <span className="shrink-0 tabular-nums">{formatEuro(item.price)}</span>
              </button>
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Pièce saisie directement : propositions de la base pendant la frappe (désignation ou
 * référence), puis enregistrement dans la base avant l'ajout de la ligne.
 */
/** Pièce de la base dont une référence (constructeur ou de marque) est exactement celle saisie. */
function matchReference(references: PartReference[], text: string) {
  const key = refKey(text);
  if (key.length < 3 || !/[0-9]/.test(key)) return { usable: false, reference: null } as const;
  const found = references.filter((reference) => reference.ref_key === key);
  const parts = new Set(found.map((reference) => reference.part_id));
  return { usable: true, reference: parts.size === 1 ? (found[0] ?? null) : null } as const;
}

function PartDialog({
  onAdd,
  onClose,
  documentLabel,
}: {
  onAdd: (line: NewLine) => Promise<unknown>;
  onClose: () => void;
  documentLabel?: 'devis' | 'facture' | undefined;
}) {
  const form = useForm<PartLineValues>({
    resolver: zodResolver(partLineSchema),
    defaultValues: { ...partToForm(null), quantity: '1' },
  });
  const [picked, setPicked] = useState<Part | null>(null);
  const [reference, setReference] = useState('');
  const [choice, setChoice] = useState<PriceChoice | null>(null);
  const [keepSale, setKeepSale] = useState(false);
  const designation = useWatch({ control: form.control, name: 'designation' });
  const quantity = useWatch({ control: form.control, name: 'quantity' });
  const saleText = useWatch({ control: form.control, name: 'sale_price' });
  const [saving, setSaving] = useState(false);
  const queryClient = useQueryClient();
  const references = usePartReferences();
  const figuresList = usePartFigures();

  // Référence saisie : pièce connue (une seule) ou jamais achetée
  const match = useMemo(() => matchReference(references.data ?? [], reference), [references.data, reference]);
  const matched = usePart(match.reference?.part_id ?? null);
  const piece = picked ?? (match.reference ? (matched.data ?? null) : null);
  const pieceRefs = (references.data ?? []).filter((item) => item.part_id === piece?.id);
  const figures = figuresList.data?.find((row) => row.part_id === piece?.id);
  const unknown = !picked && match.usable && !match.reference && references.isSuccess;

  /** Prix d'achat repris d'un achat (dernier ou plus bas) : la marge donne la vente. */
  const choose = (next: PriceChoice, from: Part | null = piece, rows: PartFigures | undefined = figures) => {
    if (!rows) return;
    const price = next === 'last' ? rows.last_price : rows.lowest_price;
    if (price === null) return;
    setChoice(next);
    const current = marginPercent(
      decimalValue(form.getValues('purchase_price')),
      decimalValue(form.getValues('sale_price')),
    );
    const margin =
      from?.margin_kind === 'percent' && from.margin_value !== null ? from.margin_value : current;
    const supplier = next === 'last' ? rows.last_supplier_name : rows.lowest_supplier_name;
    const brand = next === 'last' ? rows.last_brand : rows.lowest_brand;
    const ref = next === 'last' ? rows.last_ref : rows.lowest_ref;
    const set = (
      name: 'purchase_price' | 'supplier_name' | 'brand' | 'manufacturer_ref' | 'sale_price',
      value: string,
    ) => form.setValue(name, value, { shouldDirty: true, shouldValidate: true });
    set('purchase_price', decimalText(price));
    if (supplier) set('supplier_name', supplier);
    if (ref) {
      set('manufacturer_ref', ref);
      set('brand', brand ?? '');
    }
    const sale = saleFromMargin(price, margin);
    if (sale !== null) set('sale_price', decimalText(sale));
  };

  /** Pièce reprise de la base : ses informations, puis le dernier achat. */
  const fill = (part: Part, typed: PartReference | null) => {
    form.reset({ ...partToForm(part), quantity: form.getValues('quantity') });
    if (typed?.kind === 'oem') form.setValue('oem_ref', typed.ref);
    if (typed?.kind === 'brand') {
      form.setValue('manufacturer_ref', typed.ref);
      form.setValue('brand', typed.brand ?? '');
    }
    setChoice(null);
    setKeepSale(false);
    const rows = figuresList.data?.find((row) => row.part_id === part.id);
    if (rows?.last_price !== null && rows?.last_price !== undefined) choose('last', part, rows);
  };

  const latest = useRef('');
  /** Référence saisie : pièce connue chargée puis reprise (si la saisie n'a pas changé entre-temps). */
  const typeReference = (text: string) => {
    setReference(text);
    setPicked(null);
    setChoice(null);
    const found = matchReference(references.data ?? [], text).reference;
    if (!found) return;
    void queryClient
      .fetchQuery({ queryKey: [...partsKey, 'part', found.part_id], queryFn: () => fetchPart(found.part_id) })
      .then((part) => {
        if (part && latest.current === text) fill(part, found);
      });
  };

  const pick = (part: Part) => {
    setPicked(part);
    fill(part, null);
  };

  const sale = decimalValue(saleText ?? '');
  const offerSale = piece !== null && sale !== null && sale !== piece.sale_price;

  const submit = form.handleSubmit(async (values) => {
    // Prix de vente facultatif, comme sur l'OR : il se complète ensuite sur la ligne
    const input = partFromForm(values);
    // Référence jamais achetée : gardée sur la ligne, la pièce sera créée quand elle sera posée sur un OR
    if (unknown && !input.manufacturer_ref && !input.oem_ref) input.manufacturer_ref = reference.trim();
    const quantity = decimalValue(values.quantity) ?? 1;
    setSaving(true);
    try {
      // Un devis n'est jamais un achat : la pièce n'est ni créée ni modifiée, sauf son prix de vente (case)
      if (piece && keepSale && offerSale) {
        await savePartSalePrice(piece.id, input.sale_price ?? null, input.purchase_price ?? null);
        await queryClient.invalidateQueries({ queryKey: partsKey });
      }
      // Fournisseur gardé sur la ligne : la pièce peut ne pas être dans la base, ou y avoir un autre fournisseur
      const supplierId = await ensureSupplier(input.supplier_name);
      await onAdd({ line_type: 'part', ...partLinePatch(input, quantity, piece?.id ?? null, supplierId) });
    } catch (error) {
      toast.error(errorMessage(error, 'Pièce non ajoutée'));
    } finally {
      setSaving(false);
    }
  });

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Ajouter une pièce</DialogTitle>
          <DialogDescription>
            Tape n’importe quelle référence, constructeur ou de marque : si la pièce est connue, son
            historique s’affiche avec ses deux prix d’achat.
          </DialogDescription>
        </DialogHeader>
        <form id="part-line-form" noValidate className="space-y-4" onSubmit={submit}>
          <FormField
            id="part-line-reference"
            label="Référence"
            autoComplete="off"
            className="num"
            placeholder="Réf. constructeur ou de marque"
            value={reference}
            onChange={(event) => {
              latest.current = event.target.value;
              typeReference(event.target.value);
            }}
          />
          {piece && (
            <PartHistory
              partId={piece.id}
              designation={piece.designation}
              references={pieceRefs}
              figures={figures}
              choice={choice}
              onChoose={(next) => choose(next)}
            />
          )}
          {unknown && (
            <p className="card p-3 text-[13px]" role="status">
              « {reference.trim()} » : aucun achat. Saisis le prix à la main ; la pièce sera créée quand elle
              sera posée sur un OR, avec la marque et la référence indiquées.
            </p>
          )}
          <PartFields
            form={form as unknown as UseFormReturn<PartValues>}
            idPrefix="part-line"
            quantity={quantity}
            designation={
              <div className="space-y-2">
                <FormField
                  id="part-line-designation"
                  label="Désignation"
                  autoComplete="off"
                  placeholder="Désignation ou référence"
                  error={form.formState.errors.designation?.message}
                  {...form.register('designation')}
                />
                {piece ? (
                  <p className="hint flex flex-wrap items-center gap-2">
                    Repris de la base : modifie ce qu’il faut avant d’ajouter.
                    <button
                      type="button"
                      className="link"
                      onClick={() => {
                        setPicked(null);
                        setReference('');
                        latest.current = '';
                        setChoice(null);
                        form.reset({ ...partToForm(null), quantity: form.getValues('quantity') });
                      }}
                    >
                      Nouvelle pièce
                    </button>
                  </p>
                ) : (
                  <PartSuggestions text={designation} hidden={false} onPick={pick} />
                )}
              </div>
            }
          />
          <FormField
            id="part-line-quantity"
            label="Quantité"
            inputMode="decimal"
            className="num sm:max-w-[10rem]"
            error={form.formState.errors.quantity?.message}
            {...form.register('quantity')}
          />
          {piece && offerSale && (
            <label className="row items-center gap-2 text-[13px]">
              <Checkbox checked={keepSale} onCheckedChange={(checked) => setKeepSale(checked === true)} />
              Enregistrer {formatEuro(sale)} comme prix de vente de la pièce (
              {piece.sale_price === null
                ? 'aucun aujourd’hui'
                : `aujourd’hui ${formatEuro(piece.sale_price)}`}
              )
            </label>
          )}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="part-line-form" disabled={saving}>
            {saving
              ? 'Enregistrement…'
              : documentLabel === 'devis'
                ? 'Ajouter au devis'
                : documentLabel === 'facture'
                  ? 'Ajouter à la facture'
                  : 'Ajouter la pièce'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Boutons d'ajout de l'ancienne appli : ligne libre, forfait, pièce (saisie et gardée dans la base),
 * main d'œuvre au taux choisi, texte. Le document enregistre la ligne (`onAdd`).
 */
export function AddLineButtons({
  vehicleType,
  laborRate,
  lines,
  onAdd,
  tires,
}: {
  vehicleType: VehicleType;
  laborRate: number;
  /** Lignes déjà sur le document : le menu « Divers » signale celles qui y sont. */
  lines: Pick<EditableLine, 'line_type' | 'description'>[];
  onAdd: (line: NewLine) => Promise<unknown>;
  /** Pneus du stock (taille relevée sur la fiche de contrôle de l'OR). */
  tires?: {
    documentLabel: 'devis' | 'facture';
    repairOrderId: string | null;
    repairOrderNumber: string | null;
  };
}) {
  const [open, setOpen] = useState<Dialogs>(null);
  const [pending, setPending] = useState(false);

  const add = (line: NewLine) => {
    setPending(true);
    onAdd(line)
      .then(() => setOpen(null))
      .catch(() => undefined) // l'erreur est déjà signalée par le document
      .finally(() => setPending(false));
  };

  return (
    <div className="flex flex-wrap gap-2">
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => add({ line_type: 'labor', labor_category: vehicleType })}
      >
        <Plus /> Ajouter une ligne
      </Button>
      <Button variant="outline" size="sm" onClick={() => setOpen('package')}>
        <Package /> Insérer un forfait
      </Button>
      <Button variant="outline" size="sm" onClick={() => setOpen('part')}>
        <Wrench /> Ajouter une pièce
      </Button>
      {tires && (
        <Button variant="outline" size="sm" onClick={() => setOpen('tires')}>
          <CircleDot /> Pneus du stock
        </Button>
      )}
      <Button variant="outline" size="sm" onClick={() => setOpen('labor')}>
        <Clock /> Ajouter de la main d’œuvre
      </Button>
      <Button
        variant="ghost"
        size="sm"
        disabled={pending}
        onClick={() => add({ line_type: 'text', quantity: 1 })}
      >
        <Type /> Insérer une ligne de texte
      </Button>
      <MiscLinesMenu lines={lines} disabled={pending} onAdd={add} />

      {open === 'labor' && (
        <LaborDialog
          rate={laborRate}
          vehicleType={vehicleType}
          onClose={() => setOpen(null)}
          onAdd={({ description, hours, rate, category, rateId }) =>
            add({
              line_type: 'labor',
              description,
              hours,
              quantity: hours,
              unit_price: rate,
              labor_category: category,
              ...(rateId && { labor_rate_id: rateId }),
            })
          }
        />
      )}
      {open === 'package' && (
        <PackageDialog
          vehicleType={vehicleType}
          onClose={() => setOpen(null)}
          onAdd={(item) =>
            add({
              line_type: 'package',
              description: item.details ? `${item.name}\n${item.details}` : item.name,
              unit_price: item.price,
              standard_hours: item.standard_hours,
              package_id: item.id,
              labor_category: item.category ?? vehicleType,
            })
          }
        />
      )}
      {open === 'tires' && tires && (
        <TirePickDialog vehicleType={vehicleType} {...tires} onClose={() => setOpen(null)} onAdd={onAdd} />
      )}
      {open === 'part' && (
        <PartDialog
          documentLabel={tires?.documentLabel}
          onClose={() => setOpen(null)}
          // Fenêtre fermée une fois la ligne enregistrée (l'erreur est signalée par le document)
          onAdd={(line) => onAdd(line).then(() => setOpen(null))}
        />
      )}
    </div>
  );
}
