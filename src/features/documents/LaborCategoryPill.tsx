import { useState, type CSSProperties } from 'react';
import { Pencil } from 'lucide-react';
import { decimalText } from '@/lib/numbers';
import { useLaborRates } from './hooks';
import {
  ADDED_LABOR_COLORS,
  DEFAULT_LABOR_CATEGORY,
  LABOR_CATEGORY_COLORS,
  laborRateKey,
  type LaborCategory,
  type VehicleType,
} from './lines';

/** Changement de type : le prix suit le taux du nouveau type s'il était celui de l'ancien. */
export interface LaborCategoryPatch {
  labor_category: LaborCategory;
  /** Type ajouté dans les Réglages ; vide pour un taux de base. */
  labor_rate_id: string | null;
  unit_price?: number;
}

/**
 * Pastille du type d'une ligne de main d'œuvre (couleur propre à chaque type), avec un petit stylo
 * pour le changer : taux de base et types ajoutés dans les Réglages. Sans catégorie enregistrée, ou
 * type ajouté supprimé depuis : catégorie de la ligne, mécanique poids lourds par défaut. Un type
 * ajouté garde la catégorie du véhicule, comme à l'ajout de main d'œuvre. Un prix négocié (taux du
 * client, prix corrigé) est gardé.
 */
export function LaborCategoryPill({
  category,
  rateId,
  vehicleType,
  hours,
  unitPrice,
  description,
  locked,
  onChange,
}: {
  category: LaborCategory | null | undefined;
  rateId: string | null | undefined;
  vehicleType: VehicleType;
  hours?: number | null | undefined;
  unitPrice: number | null;
  description: string;
  locked: boolean;
  onChange: (patch: LaborCategoryPatch) => void;
}) {
  const rates = useLaborRates().data ?? [];
  const [editing, setEditing] = useState(false);
  const base = category ?? DEFAULT_LABOR_CATEGORY;
  const addedIndex = rates.filter((rate) => rate.category === null).findIndex((rate) => rate.id === rateId);
  const added = addedIndex >= 0;
  const currentRate = rates.find((rate) => (added ? rate.id === rateId : rate.category === base));
  const current = currentRate ? laborRateKey(currentRate) : base;
  const label = currentRate?.label ?? base.toUpperCase();
  const color = added
    ? ADDED_LABOR_COLORS[addedIndex % ADDED_LABOR_COLORS.length]
    : LABOR_CATEGORY_COLORS[base];
  const name = description || 'la ligne';

  if (editing) {
    return (
      <select
        aria-label={`Catégorie de main d’œuvre de ${name}`}
        className="inp mt-0.5 h-8 w-auto shrink-0 py-0 text-[13px]"
        autoFocus
        value={current}
        onBlur={() => setEditing(false)}
        onChange={(event) => {
          setEditing(false);
          const next = rates.find((rate) => laborRateKey(rate) === event.target.value);
          if (!next || next === currentRate) return;
          onChange({
            labor_category: next.category ?? vehicleType,
            labor_rate_id: next.category === null ? next.id : null,
            ...(unitPrice === currentRate?.hourly_rate && { unit_price: next.hourly_rate }),
          });
        }}
      >
        {rates.map((rate) => (
          <option key={rate.id} value={laborRateKey(rate)}>
            {rate.label}
          </option>
        ))}
      </select>
    );
  }

  return (
    <span className="mt-1.5 inline-flex shrink-0 items-center gap-0.5">
      <span className="badge" style={{ '--c': color } as CSSProperties} aria-label={`Main d’œuvre ${label}`}>
        MO {label}
        {hours !== null && hours !== undefined && ` · ${decimalText(hours)} h`}
      </span>
      {!locked && (
        <button
          type="button"
          className="ibtn sm ghost size-6!"
          aria-label={`Changer la catégorie de main d’œuvre de ${name}`}
          title="Changer la catégorie de main d’œuvre"
          onClick={() => setEditing(true)}
        >
          <Pencil className="size-3.5" />
        </button>
      )}
    </span>
  );
}
