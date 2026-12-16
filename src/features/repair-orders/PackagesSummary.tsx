import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import { formatVatRate, packagesTotals, type PackagesSummaryData } from './packages-summary';

/**
 * Forfaits de l'OR dans ce que le client signe (même format que le dépannage) : intitulé et prix HT
 * de chaque forfait ; total HT, TVA et TTC si tout est au forfait, sinon les autres tâches
 * « au temps passé ».
 */
export function PackagesSummary({
  summary,
  roadsidePrice = null,
  big = false,
  className,
}: {
  summary: PackagesSummaryData;
  /** Prix du déplacement (dépannage), compté dans le total. */
  roadsidePrice?: number | null;
  /** Total TTC en plus grand (borne, page du lien). */
  big?: boolean;
  className?: string;
}) {
  const totals = packagesTotals(summary, roadsidePrice);
  return (
    <div
      role="group"
      aria-label="Forfaits"
      className={cn('col gap-1.5 text-[14.5px] leading-snug', className)}
    >
      {summary.items.map((item, index) => (
        <p key={index} className="row flex-wrap justify-between gap-x-4">
          <span>{item.name}</span>
          <b className="num whitespace-nowrap">{formatEuro(item.price)} HT</b>
        </p>
      ))}
      {totals ? (
        <div className="col mt-0.5 gap-0.5 border-t pt-2">
          <p className="row muted flex-wrap justify-between gap-x-4 text-[13px]">
            <span>{roadsidePrice ? 'Total HT, déplacement compris' : 'Total HT'}</span>
            <span className="num">{formatEuro(totals.ht)}</span>
          </p>
          <p className="row muted flex-wrap justify-between gap-x-4 text-[13px]">
            <span>TVA {formatVatRate(summary.vat_rate)}</span>
            <span className="num">{formatEuro(totals.vat)}</span>
          </p>
          <p className={cn('row flex-wrap justify-between gap-x-4', big && 'text-lg')}>
            <b>Total TTC</b>
            <b className="num whitespace-nowrap">{formatEuro(totals.ttc)}</b>
          </p>
        </div>
      ) : (
        <div className="col mt-0.5 gap-1 border-t pt-2">
          {summary.tasks.map((task, index) => (
            <p key={index} className="row flex-wrap justify-between gap-x-4">
              <span>{task}</span>
              <span className="muted whitespace-nowrap">au temps passé</span>
            </p>
          ))}
          <p className="hint">
            Ces travaux sont facturés au temps passé. Tout travail en plus vous sera proposé par devis avant
            d’être fait.
          </p>
        </div>
      )}
    </div>
  );
}
