import { Fragment, type ReactNode } from 'react';
import { Gift, GripVertical, Pencil, Trash2 } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { decimalText, formatEuro, parseDecimal } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import { LaborCategoryPill } from './LaborCategoryPill';
import { isOfferedLine, lineNet, type EditableLine, type LineType, type VehicleType } from './lines';
import type { LineDrag } from './SortableLines';

const TYPE_LABELS: Partial<Record<LineType, string>> = {
  labor: 'Main d’œuvre',
  package: 'Forfait',
  part: 'Pièce',
  subcontract: 'Sous-traitance',
  consumable: 'Consommable',
  travel: 'Déplacement',
  rental: 'Location',
  vehicle: 'Véhicule',
};

/** Champ intégré au tableau (maquette) : sans bord, le bord apparaît au survol. */
const INLINE_INPUT =
  'h-[34px] rounded-lg border-transparent bg-transparent px-2 hover:border-input focus-visible:border-ring disabled:opacity-100';

type NumericField = 'unit_price' | 'quantity' | 'discount_percent';
export type LinePatch = Partial<
  Pick<EditableLine, 'description' | 'labor_category' | 'labor_rate_id' | NumericField>
>;

/** Valeur saisie → valeur enregistrable (undefined = saisie refusée, on garde l'ancienne). */
function parseField(field: NumericField, text: string): number | null | undefined {
  const value = parseDecimal(text);
  if (value === null) return field === 'unit_price' ? null : field === 'discount_percent' ? 0 : undefined;
  if (Number.isNaN(value)) return undefined;
  if (field === 'quantity' && value <= 0) return undefined;
  if (field === 'discount_percent' && value > 100) return undefined;
  return Math.round(value * 100) / 100;
}

function NumberCell({
  line,
  field,
  label,
  locked,
  onSave,
}: {
  line: EditableLine;
  field: NumericField;
  label: string;
  locked: boolean;
  onSave: (patch: LinePatch) => void;
}) {
  const current = line[field];
  return (
    <Input
      aria-label={label}
      inputMode="decimal"
      className={INLINE_INPUT + ' text-right tabular-nums'}
      defaultValue={field === 'discount_percent' && current === 0 ? '' : decimalText(current)}
      placeholder={field === 'discount_percent' ? '0' : undefined}
      key={`${line.id}-${field}-${String(current)}`}
      disabled={locked}
      onBlur={(event) => {
        const value = parseField(field, event.target.value);
        if (value === undefined) {
          event.target.value = decimalText(current);
          return;
        }
        if (value !== current) onSave({ [field]: value });
      }}
    />
  );
}

/** En-têtes de colonnes (carte assez large), alignés sur `LineRow`. */
export function LineColumns({ ttc = false }: { ttc?: boolean }) {
  return (
    <div className="@container">
      <div className="hidden h-[42px] grid-cols-[1fr_5rem_7.5rem_5.5rem_7rem_6.75rem] items-center gap-2 border-y bg-head px-6 text-[12.5px] font-semibold text-muted-foreground @[50rem]:grid">
        <span>Prestation / pièce</span>
        <span className="text-right">Qté</span>
        <span className="text-right">Prix unit. {ttc ? 'TTC' : 'HT'}</span>
        <span className="text-right">Remise %</span>
        <span className="text-right">Net {ttc ? 'TTC' : 'HT'}</span>
      </div>
    </div>
  );
}

/** Colonne d'un montant : son titre au-dessus tant que la carte n'a pas la place des en-têtes. */
function StackedCell({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="col min-w-0 gap-0.5">
      <span aria-hidden className="hint text-right text-[11.5px] @[50rem]:hidden">
        {title}
      </span>
      {children}
    </div>
  );
}

/** Ligne d'un devis ou d'une facture : enregistrée à la sortie de chaque champ (comme l'ancienne appli). */
export function LineRow({
  line,
  vehicleType,
  locked,
  onSave,
  onDelete,
  deleting = false,
  drag,
  onEditPart,
}: {
  line: EditableLine;
  /** Type du véhicule : catégorie d'une ligne passée à un type de main d'œuvre ajouté. */
  vehicleType: VehicleType;
  locked: boolean;
  onSave: (patch: LinePatch) => void;
  onDelete: () => void;
  deleting?: boolean;
  /** Ligne déplaçable (document modifiable) : poignée à gauche de la désignation. */
  drag?: LineDrag;
  /** Pièce : ouvre sa fiche (références, marque, fournisseur, prix). */
  onEditPart?: () => void;
}) {
  const isText = line.line_type === 'text';
  const label = TYPE_LABELS[line.line_type];
  const offered = isOfferedLine(line);

  return (
    <li ref={drag?.ref} style={drag?.style} className="@container border-b bg-card last:border-0">
      {/* Colonnes selon la place de la carte, pas de l'écran : la colonne latérale la réduit. */}
      <div
        className={cn(
          'grid grid-cols-[1fr_auto] items-center gap-2 px-4 py-2 @[50rem]:grid-cols-[1fr_5rem_7.5rem_5.5rem_7rem_6.75rem] @[50rem]:px-6',
          drag?.dragging && 'shadow-md',
        )}
      >
        <div className="flex min-w-0 items-start gap-1">
          {drag && (
            <button
              type="button"
              className="ibtn sm ghost mt-0.5 shrink-0 cursor-grab touch-none active:cursor-grabbing"
              aria-label={`Déplacer ${line.description || 'la ligne'}`}
              title="Glisser pour déplacer la ligne"
              {...drag.handle.attributes}
              {...drag.handle.listeners}
            >
              <GripVertical className="i s" />
            </button>
          )}
          <div className="flex min-w-0 flex-1 flex-wrap items-start gap-x-2">
            {line.line_type === 'labor' && line.labor_category !== undefined ? (
              <LaborCategoryPill
                category={line.labor_category}
                rateId={line.labor_rate_id}
                vehicleType={vehicleType}
                hours={line.hours}
                unitPrice={line.unit_price}
                description={line.description}
                locked={locked}
                onChange={onSave}
              />
            ) : (
              label && (
                <span className="tag mt-1.5 shrink-0">
                  {label}
                  {line.line_type === 'labor' &&
                    line.hours !== null &&
                    line.hours !== undefined &&
                    ` · ${decimalText(line.hours)} h`}
                </span>
              )
            )}
            <Textarea
              aria-label="Désignation"
              rows={1}
              className={cn(
                INLINE_INPUT,
                'field-sizing-content h-auto min-h-[34px] resize-none py-1.5 leading-snug',
                isText && 'text-muted-foreground italic',
              )}
              defaultValue={line.description}
              key={`${line.id}-${line.description}`}
              disabled={locked}
              placeholder={isText ? 'Texte libre (remarque, conditions…)' : 'Prestation / pièce'}
              onBlur={(event) => {
                if (event.target.value !== line.description) onSave({ description: event.target.value });
              }}
            />
            {offered && (
              <span className="badge s-ok mb-1 ml-2 basis-full sm:basis-auto">Offert à titre commercial</span>
            )}
          </div>
        </div>
        <div className="flex justify-end gap-0.5 @[50rem]:order-last">
          {onEditPart && line.line_type === 'part' && (
            <button
              type="button"
              className="ibtn sm ghost"
              aria-label={`Modifier la fiche de ${line.description || 'la pièce'}`}
              title="Modifier la fiche de la pièce"
              disabled={locked}
              onClick={onEditPart}
            >
              <Pencil className="i s" />
            </button>
          )}
          {!isText && (
            <button
              type="button"
              className={cn('ibtn sm ghost', offered && 'text-primary')}
              aria-label={
                offered
                  ? `Ne plus offrir ${line.description || 'la ligne'}`
                  : `Offrir ${line.description || 'la ligne'}`
              }
              aria-pressed={offered}
              title={offered ? 'Ne plus offrir' : 'Offrir (geste commercial)'}
              disabled={locked}
              onClick={() => onSave({ discount_percent: offered ? 0 : 100 })}
            >
              <Gift className="i s" />
            </button>
          )}
          <button
            type="button"
            className="ibtn sm ghost"
            aria-label={`Supprimer ${line.description || 'la ligne'}`}
            disabled={locked || deleting}
            onClick={onDelete}
          >
            <Trash2 className="i s" />
          </button>
        </div>
        {isText ? (
          <span className="hidden @[50rem]:col-span-4 @[50rem]:block" />
        ) : (
          <div className="col-span-2 grid grid-cols-4 items-center gap-2 @[50rem]:col-span-4 @[50rem]:grid-cols-[5rem_7.5rem_5.5rem_7rem]">
            <StackedCell title="Qté">
              <NumberCell line={line} field="quantity" label="Quantité" locked={locked} onSave={onSave} />
            </StackedCell>
            <StackedCell title="Prix unit.">
              <NumberCell
                line={line}
                field="unit_price"
                label="Prix unit. HT"
                locked={locked}
                onSave={onSave}
              />
            </StackedCell>
            <StackedCell title="Remise %">
              <NumberCell
                line={line}
                field="discount_percent"
                label="Remise %"
                locked={locked}
                onSave={onSave}
              />
            </StackedCell>
            <StackedCell title="Net">
              <span className="num b text-right" aria-label="Net HT">
                {formatEuro(lineNet(line))}
              </span>
            </StackedCell>
          </div>
        )}
      </div>
    </li>
  );
}

/** Totaux HT, valeur offerte, TVA par taux, TTC. */
export function TotalsList({
  totals,
  offered = 0,
}: {
  totals: { ht: number; ttc: number; rates: { rate: number; amount: number }[] };
  /** Valeur des prestations offertes (« Dont offert »). */
  offered?: number;
}) {
  return (
    <dl
      className="ml-auto grid w-full max-w-[280px] grid-cols-[1fr_auto] items-baseline gap-x-4 gap-y-2.5 text-right"
      aria-label="Totaux"
    >
      <dt className="muted">Total HT</dt>
      <dd className="num">{formatEuro(totals.ht)}</dd>
      {offered > 0 && (
        <>
          <dt className="muted">Dont offert</dt>
          <dd className="num">{formatEuro(offered)}</dd>
        </>
      )}
      {totals.rates.map(({ rate, amount }) => (
        <Fragment key={rate}>
          <dt className="muted">TVA ({String(rate).replace('.', ',')} %)</dt>
          <dd className="num">{formatEuro(amount)}</dd>
        </Fragment>
      ))}
      <dt className="b text-base">Total TTC</dt>
      <dd className="num disp text-2xl font-bold">{formatEuro(totals.ttc)}</dd>
    </dl>
  );
}
