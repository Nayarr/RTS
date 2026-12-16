import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { addPartCore, deletePartCore, setPartCoreAmount, type PartCore } from '@/features/consignes/api';
import { partCoresKey } from '@/features/consignes/hooks';
import { decimalField, decimalText, decimalValue } from '@/lib/numbers';
import { fetchPart, saveCatalogPart } from '@/features/catalogs/api';
import { MarginField } from '@/features/catalogs/MarginField';
import { PartSuggestions } from '@/features/catalogs/PartSuggestions';
import { marginPercent } from '@/lib/margin';
import type { RoLine } from '../api';
import { useRepairOrderMutation } from '../hooks';
import {
  PART_ORDER_META,
  partFromCatalog,
  partLineFromForm,
  partLineSchema,
  partLineToForm,
  type PartLineValues,
} from '../supplies';
import { addPartLine, updatePartLine } from '../supplies-api';
import { useQueryClient } from '@tanstack/react-query';
import { partsKey } from '@/features/catalogs/hooks';

interface PartLineDialogProps {
  repairOrderId: string;
  /** Pièce modifiée, ou `null` pour en ajouter une. */
  line: RoLine | null;
  supplierName: string | null;
  /** Consigne de l'ancienne pièce, s'il y en a une. */
  core?: PartCore | null;
  nextPosition: number;
  onClose: () => void;
}

export function PartLineDialog({
  repairOrderId,
  line,
  supplierName,
  core = null,
  nextPosition,
  onClose,
}: PartLineDialogProps) {
  // Consigne : case et montant gardés à part du formulaire de la pièce
  const [hasCore, setHasCore] = useState(core !== null);
  const [coreAmount, setCoreAmount] = useState(decimalText(core?.amount_ht ?? null));
  const coreAmountError = hasCore
    ? decimalField().safeParse(coreAmount).error?.issues[0]?.message
    : undefined;
  const {
    control,
    register,
    handleSubmit,
    getValues,
    setValue,
    reset,
    formState: { errors },
  } = useForm<PartLineValues>({
    resolver: zodResolver(partLineSchema),
    defaultValues: partLineToForm(line, supplierName),
  });

  // Pièce reprise de la base : plus de propositions pendant la saisie, la ligne reste sur cette pièce
  const [picked, setPicked] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const [description, quantity, unitPrice, purchasePrice] = useWatch({
    control,
    name: ['description', 'quantity', 'unit_price', 'purchase_price'],
  });

  const saveCore = async (lineId: string) => {
    const amount = decimalValue(coreAmount);
    if (hasCore && !core) await addPartCore(repairOrderId, lineId, amount);
    else if (hasCore && core && amount !== core.amount_ht) await setPartCoreAmount(core.id, amount);
    else if (!hasCore && core) await deletePartCore(core.id);
    else return;
    await queryClient.invalidateQueries({ queryKey: partCoresKey });
  };

  const save = useRepairOrderMutation(
    async (values: PartLineValues) => {
      const input = partLineFromForm(values);
      // Pneu du stock : la ligne reste celle du lot (réservé, sorti du stock à la facture), hors catalogue
      const linked = line?.part_id ? await fetchPart(line.part_id) : null;
      if (line && linked?.is_tire) return updatePartLine(line.id, { ...input, part_id: linked.id });
      // Pièce retrouvée par ses références (ou celle reprise de la base) : jamais de doublon
      const partId = await saveCatalogPart(
        {
          designation: input.description,
          manufacturer_ref: input.manufacturer_ref,
          oem_ref: input.oem_ref,
          brand: input.brand,
          supplier_name: input.supplier_name,
          // Référence véhicule laissée vide : celle de la base est gardée
          ...(values.vehicle_ref.trim() ? { vehicle_ref: values.vehicle_ref.trim() } : {}),
          purchase_price: input.purchase_price,
          sale_price: input.unit_price,
          margin_kind: 'percent',
          margin_value: marginPercent(input.purchase_price, input.unit_price),
        },
        { partId: picked ?? line?.part_id ?? null },
      );
      // Nouvelle pièce ou nouveaux prix : proposés tout de suite à la prochaine saisie
      await queryClient.invalidateQueries({ queryKey: partsKey });
      const withPart = { ...input, part_id: partId };
      const lineId = line
        ? (await updatePartLine(line.id, withPart), line.id)
        : await addPartLine(repairOrderId, nextPosition, withPart);
      await saveCore(lineId);
    },
    line ? 'Pièce mise à jour' : 'Pièce ajoutée',
  );

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{line ? 'Modifier la pièce' : 'Ajouter une pièce'}</DialogTitle>
          <DialogDescription>Pièce fournie pour cette intervention, facturée avec l’OR.</DialogDescription>
        </DialogHeader>

        <form
          id="part-line-form"
          noValidate
          className="space-y-4"
          onSubmit={handleSubmit((values) => !coreAmountError && save.mutate(values, { onSuccess: onClose }))}
        >
          <div className="space-y-2">
            <FormField
              id="part-line-description"
              label="Désignation"
              autoComplete="off"
              placeholder="Désignation ou référence"
              error={errors.description?.message}
              {...register('description')}
            />
            <PartSuggestions
              text={description}
              hidden={picked !== null || line !== null}
              onPick={(part) => {
                setPicked(part.id);
                reset(partFromCatalog(part, getValues()));
              }}
            />
          </div>
          {/* Mêmes champs, même ordre que la pièce ajoutée à un devis (PartFields) */}
          <div className="grid gap-3 sm:grid-cols-2">
            <FormField
              id="part-line-vehicle-ref"
              label="Référence véhicule"
              placeholder="Ex : Volvo FH 500"
              {...register('vehicle_ref')}
            />
            <FormField
              id="part-line-manufacturer-ref"
              label="Réf. fabricant"
              className="num"
              {...register('manufacturer_ref')}
            />
            <FormField
              id="part-line-oem-ref"
              label="Réf. constructeur"
              className="num"
              {...register('oem_ref')}
            />
            <FormField id="part-line-brand" label="Marque" {...register('brand')} />
            <FormField id="part-line-supplier" label="Fournisseur" {...register('supplier_name')} />
            <FormField
              id="part-line-purchase"
              label="Prix d’achat HT (€)"
              inputMode="decimal"
              className="num"
              error={errors.purchase_price?.message}
              {...register('purchase_price')}
            />
            <FormField
              id="part-line-shipping"
              label="Frais de port HT (€)"
              inputMode="decimal"
              className="num"
              error={errors.shipping_cost?.message}
              {...register('shipping_cost')}
            />
            <FormField
              id="part-line-sale"
              label="Prix de vente HT (€)"
              inputMode="decimal"
              className="num"
              error={errors.unit_price?.message}
              {...register('unit_price')}
            />
            <MarginField
              id="part-line-margin"
              purchase={purchasePrice}
              sale={unitPrice}
              quantity={quantity}
              onSale={(sale) => setValue('unit_price', sale, { shouldDirty: true, shouldValidate: true })}
            />
          </div>
          <FormField
            id="part-line-quantity"
            label="Quantité"
            inputMode="decimal"
            className="num sm:max-w-[10rem]"
            error={errors.quantity?.message}
            {...register('quantity')}
          />
          <Controller
            control={control}
            name="order_status"
            render={({ field }) => (
              <div className="space-y-2">
                <Label htmlFor="part-line-order-status">Commande</Label>
                <select
                  id="part-line-order-status"
                  className="inp"
                  value={field.value}
                  onChange={field.onChange}
                >
                  {Object.entries(PART_ORDER_META).map(([value, meta]) => (
                    <option key={value} value={value}>
                      {meta.label}
                    </option>
                  ))}
                </select>
              </div>
            )}
          />
          <div className="space-y-3 rounded-lg border p-3">
            <label className="row cursor-pointer gap-2.5 text-sm font-medium">
              <Checkbox
                checked={hasCore}
                onCheckedChange={(checked) => setHasCore(checked === true)}
                aria-describedby="part-line-core-hint"
              />
              Ancienne pièce en consigne
            </label>
            <p id="part-line-core-hint" className="hint">
              Échange standard : l’ancienne pièce est à renvoyer au fournisseur pour le remboursement de la
              consigne. Suivi dans la page Consignes.
            </p>
            {hasCore && (
              <FormField
                id="part-line-core-amount"
                label="Consigne HT (€)"
                inputMode="decimal"
                className="num sm:max-w-[10rem]"
                hint="Facultatif"
                error={coreAmountError}
                value={coreAmount}
                onChange={(event) => setCoreAmount(event.target.value)}
              />
            )}
          </div>
        </form>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Annuler
          </Button>
          <Button type="submit" form="part-line-form" disabled={save.isPending}>
            {save.isPending ? 'Enregistrement…' : 'Enregistrer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
