import { useMemo, useState, type CSSProperties } from 'react';
import { formatEuro } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import type { PartPurchase } from './api';
import { brandRef, frDate } from './part-figures';

/** Couleur de chaque fournisseur, dans l'ordre de la légende. */
const COLORS = ['var(--primary)', '#4750b5', '#c98a00', '#2a6b52', '#7c3aed', '#b5453a'];
const MONTHS = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];
const ALL = '';

interface Series {
  key: string;
  name: string;
  color: string;
  points: PartPurchase[];
}

const supplierKey = (purchase: PartPurchase) => purchase.supplier_id ?? ALL;
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T12:00:00`).getTime();

/** Courbes par fournisseur (du plus ancien achat au plus récent). */
function supplierSeries(purchases: PartPurchase[]): Series[] {
  const bySupplier = new Map<string, PartPurchase[]>();
  for (const purchase of [...purchases].sort((a, b) => day(a.purchased_on) - day(b.purchased_on))) {
    const key = supplierKey(purchase) || 'none';
    bySupplier.set(key, [...(bySupplier.get(key) ?? []), purchase]);
  }
  return [...bySupplier].map(([key, points], index) => ({
    key,
    name: points[0]?.supplier_name ?? 'Sans fournisseur',
    color: COLORS[index % COLORS.length] ?? 'var(--primary)',
    points,
  }));
}

/**
 * Évolution du prix d'achat d'une pièce (SVG, style des graphiques du pilotage) : une courbe par
 * fournisseur, filtre par fournisseur, détail d'un achat au survol d'un point.
 */
export function PriceChart({ purchases }: { purchases: PartPurchase[] }) {
  const series = useMemo(() => supplierSeries(purchases), [purchases]);
  const [filter, setFilter] = useState(ALL);
  const [active, setActive] = useState<PartPurchase | null>(null);
  const shown = filter === ALL ? series : series.filter((line) => line.key === filter);

  const width = 690;
  const height = 190;
  const left = 46;
  const right = 10;
  const top = 10;
  const bottom = 164;
  const points = shown.flatMap((line) => line.points);
  const prices = points.map((point) => point.unit_price);
  const [low, high] = [Math.min(...prices), Math.max(...prices)];
  const pad = Math.max((high - low) * 0.15, high * 0.04, 0.5);
  const [yMin, yMax] = [Math.max(0, low - pad), high + pad];
  const days = points.map((point) => day(point.purchased_on));
  const [xMin, xMax] = [Math.min(...days), Math.max(...days)];
  const x = (iso: string) =>
    xMax === xMin
      ? (left + width - right) / 2
      : left + ((day(iso) - xMin) / (xMax - xMin)) * (width - right - left);
  const y = (price: number) => bottom - ((price - yMin) / (yMax - yMin)) * (bottom - top);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((ratio) => yMin + ratio * (yMax - yMin));

  // Un repère par mois entre le premier et le dernier achat
  const months: { label: string; at: number }[] = [];
  if (points.length) {
    const cursor = new Date(xMin);
    cursor.setDate(1);
    while (cursor.getTime() <= xMax) {
      const at = Math.max(cursor.getTime(), xMin);
      months.push({
        label: MONTHS[cursor.getMonth()] ?? '',
        at:
          xMax === xMin
            ? (left + width - right) / 2
            : left + ((at - xMin) / (xMax - xMin)) * (width - right - left),
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }
  }

  const tipStyle = (purchase: PartPurchase): CSSProperties => {
    const px = x(purchase.purchased_on);
    return px > width / 2
      ? { right: `${((width - px + 8) / width) * 100}%`, top: 8 }
      : { left: `${((px + 8) / width) * 100}%`, top: 8 };
  };

  return (
    <section className="card col gap-3 p-4" aria-label="Évolution du prix d’achat">
      <div className="row flex-wrap items-center justify-between gap-2">
        <h2 className="text-[15px] font-semibold">Évolution du prix d’achat</h2>
        {series.length > 1 && (
          <div className="seg" role="group" aria-label="Fournisseur du graphique">
            {[{ key: ALL, name: 'Tous' }, ...series].map((line) => (
              <button
                key={line.key}
                type="button"
                className={cn(filter === line.key && 'on')}
                aria-pressed={filter === line.key}
                onClick={() => {
                  setFilter(line.key);
                  setActive(null);
                }}
              >
                {line.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <ul className="row flex-wrap gap-4 text-[13px]" aria-label="Légende">
        {shown.map((line) => (
          <li key={line.key} className="row items-center gap-1.5">
            <i className="inline-block size-2 rounded-full" style={{ background: line.color }} />
            {line.name}
          </li>
        ))}
      </ul>
      {points.length === 0 ? (
        <p className="empty">Aucun achat : la courbe commence à la première pièce posée sur un OR.</p>
      ) : (
        <figure className="relative m-0" onPointerLeave={() => setActive(null)}>
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-auto w-full [&_text]:fill-muted-foreground [&_text]:font-sans [&_text]:text-[11.5px]"
            role="img"
            aria-hidden
          >
            <g stroke="var(--border)">
              {ticks.map((tick) => (
                <line key={tick} x1={left} y1={y(tick)} x2={width - right} y2={y(tick)} />
              ))}
            </g>
            {ticks.map((tick) => (
              <text key={tick} x="0" y={y(tick) + 4}>
                {formatEuro(tick)}
              </text>
            ))}
            {months.map((month) => (
              <text key={`${month.label}-${month.at}`} x={month.at} y={height - 4} textAnchor="middle">
                {month.label}
              </text>
            ))}
            {active && (
              <line
                x1={x(active.purchased_on)}
                x2={x(active.purchased_on)}
                y1={top}
                y2={bottom}
                stroke="var(--muted-foreground)"
                strokeDasharray="3 3"
              />
            )}
            {shown.map((line) => (
              <g key={line.key} data-supplier={line.name}>
                {line.points.length > 1 && (
                  <polyline
                    fill="none"
                    stroke={line.color}
                    strokeWidth="2"
                    strokeLinejoin="round"
                    points={line.points
                      .map((point) => `${x(point.purchased_on)},${y(point.unit_price)}`)
                      .join(' ')}
                  />
                )}
                {line.points.map((point) => (
                  <circle
                    key={point.id}
                    cx={x(point.purchased_on)}
                    cy={y(point.unit_price)}
                    r={active?.id === point.id ? 5 : 3.5}
                    fill={line.color}
                    stroke="var(--card)"
                    strokeWidth="1.5"
                    className="cursor-pointer"
                    onPointerEnter={() => setActive(point)}
                    onPointerDown={() => setActive(point)}
                  />
                ))}
              </g>
            ))}
          </svg>
          {active && (
            <div role="tooltip" className="chart-tip" style={tipStyle(active)}>
              <b className="chart-tip-t">
                {frDate(active.purchased_on)} · {active.supplier_name ?? 'Sans fournisseur'}
              </b>
              <span className="num">
                {[
                  brandRef(active.brand, active.manufacturer_ref),
                  formatEuro(active.unit_price),
                  active.repair_order_number && `OR ${active.repair_order_number}`,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
          )}
        </figure>
      )}
    </section>
  );
}
