import { Link } from 'react-router';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import type { PartFigures, PartReference } from './api';
import { brandRef, frDate, percentLabel, risePercent } from './part-figures';
import { PartRefChips } from './PartRefChips';

export type PriceChoice = 'last' | 'lowest';

interface PartHistoryProps {
  partId: string;
  designation: string;
  references: PartReference[];
  figures: PartFigures | undefined;
  choice: PriceChoice | null;
  onChoose: (choice: PriceChoice) => void;
}

/** Carte de prix à choisir : « Dernier achat » ou « Plus bas enregistré ». */
function PriceCard({
  title,
  price,
  detail,
  selected,
  badge,
  onSelect,
}: {
  title: string;
  price: number;
  detail: string;
  selected: boolean;
  badge?: string | null;
  onSelect: () => void;
}) {
  return (
    <label
      className={cn('card col cursor-pointer gap-1.5 p-3', selected && 'border-primary ring-1 ring-primary')}
    >
      <span className="row items-center gap-2 text-[13px] font-medium">
        <input type="radio" name="part-price-choice" checked={selected} onChange={onSelect} />
        {title}
      </span>
      <span className="row items-center gap-2">
        <b className="num text-[17px]">{formatEuro(price)}</b>
        {badge && <span className="badge s-bad">{badge}</span>}
      </span>
      <span className="muted text-xs">{detail}</span>
    </label>
  );
}

/**
 * Historique d'une pièce connue, sous la référence saisie : nombre d'achats, équivalents et les deux
 * prix côte à côte (dernier achat, plus bas enregistré). Un devis n'est jamais un achat.
 */
export function PartHistory({
  partId,
  designation,
  references,
  figures,
  choice,
  onChoose,
}: PartHistoryProps) {
  const count = figures?.purchases_count ?? 0;
  const rise = risePercent(figures);
  return (
    <section
      aria-label="Historique de la pièce"
      className="col gap-3 rounded-lg border border-[color-mix(in_srgb,var(--success)_35%,transparent)] bg-[color-mix(in_srgb,var(--success)_6%,transparent)] p-3"
    >
      <div className="row items-baseline justify-between gap-2">
        <b className="text-[14px] font-semibold">
          {designation} · {count > 0 ? `déjà achetée ${count} fois` : 'jamais achetée'}
        </b>
        <Link className="link text-[13px]" to={`/stock/pieces/${partId}`} target="_blank">
          Voir la fiche
        </Link>
      </div>
      {references.length > 0 && (
        <div className="row flex-wrap items-center gap-1.5 text-[13px]">
          <span className="muted">Équivalents :</span>
          <PartRefChips references={references} showMissingOem={false} />
        </div>
      )}
      {figures?.last_price !== null && figures?.last_price !== undefined && (
        <div className="grid gap-2.5 sm:grid-cols-2" role="radiogroup" aria-label="Prix d’achat repris">
          <PriceCard
            title="Dernier achat"
            price={figures.last_price}
            badge={rise === null ? null : `▲ ${percentLabel(rise)}`}
            detail={`${brandRef(figures.last_brand, figures.last_ref) || designation} chez ${
              figures.last_supplier_name ?? 'fournisseur inconnu'
            } · ${frDate(figures.last_on)}`}
            selected={choice === 'last'}
            onSelect={() => onChoose('last')}
          />
          {figures.lowest_price !== null && (
            <PriceCard
              title="Plus bas enregistré"
              price={figures.lowest_price}
              detail={`${brandRef(figures.lowest_brand, figures.lowest_ref) || designation} chez ${
                figures.lowest_supplier_name ?? 'fournisseur inconnu'
              } · ${frDate(figures.lowest_on)}`}
              selected={choice === 'lowest'}
              onSelect={() => onChoose('lowest')}
            />
          )}
        </div>
      )}
    </section>
  );
}
