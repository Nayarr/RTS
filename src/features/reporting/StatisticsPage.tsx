import type { CSSProperties } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { ADDED_LABOR_COLORS, LABOR_CATEGORY_COLORS } from '@/features/documents/lines';
import { decimalText } from '@/lib/numbers';
import { cn } from '@/lib/utils';
import {
  fetchLaborRevenue,
  fetchPeriodDocuments,
  fetchPeriodStatistics,
  type PeriodDocument,
  type PeriodStatistics,
} from './api';
import { BarChart } from './BarChart';
import { compactAmount, formatEuroRounded, grossRevenue, OTHER_REVENUE_TYPES } from './domain';
import { ReportingHeader } from './ReportingTabs';
import {
  bucketLabel,
  bucketTitle,
  comparisonLabel,
  comparisonRange,
  evolution,
  useStatisticsPeriod,
  viewLabel,
  viewRange,
  type StatisticsView,
} from './statistics-period';
import { StatisticsPeriodBar } from './StatisticsPeriodBar';

const LABOR_FILL = 'var(--primary)';
const PARTS_FILL = 'color-mix(in srgb, var(--primary) 40%, var(--card))';

/** Pastille d'un taux : couleur de sa catégorie de base, ou d'un type ajouté (après les quatre de base). */
const laborColor = (item: { category: keyof typeof LABOR_CATEGORY_COLORS | null }, index: number) =>
  item.category === null
    ? ADDED_LABOR_COLORS[
        Math.max(index - Object.keys(LABOR_CATEGORY_COLORS).length, 0) % ADDED_LABOR_COLORS.length
      ]
    : LABOR_CATEGORY_COLORS[item.category];

const BAR_WIDTH: Record<StatisticsView, number> = { jour: 48, semaine: 60, mois: 22, annee: 48 };

const totals = (rows: PeriodStatistics[]) => {
  const sum = (pick: (row: PeriodStatistics) => number) => rows.reduce((total, row) => total + pick(row), 0);
  return {
    invoices: sum((row) => row.invoice_count),
    labor: sum((row) => row.labor_ht),
    parts: sum((row) => row.parts_ht),
    margin: sum((row) => row.parts_margin_ht),
    total: sum((row) => row.total_ht),
    gross: sum(grossRevenue),
    types: [
      {
        label: 'Atelier (main d’œuvre et pièces)',
        color: LABOR_FILL,
        amount: sum((row) => row.labor_ht + row.parts_ht),
        count: sum((row) => row.workshop_count),
      },
      ...OTHER_REVENUE_TYPES.map(({ key, count, label, color }) => ({
        label,
        color,
        amount: sum((row) => row[key]),
        count: sum((row) => row[count]),
      })),
    ],
  };
};

/** Évolution face à la période précédente : « + 6 % par rapport à novembre ». */
function Evolution({ value, previous, label }: { value: number; previous: number; label?: string }) {
  const percent = evolution(value, previous);
  if (percent === null) return null;
  return (
    <span className={cn('hint', percent > 0 && 'text-success!', percent < 0 && 'text-destructive!')}>
      {percent > 0 ? '+' : percent < 0 ? '−' : ''}
      {Math.abs(percent)} %{label && ` par rapport ${label}`}
    </span>
  );
}

/** CA de chaque activité, avant avoirs : atelier, parking, location et vente de véhicule. */
function RevenueTypes({ label, now }: { label: string; now: ReturnType<typeof totals> }) {
  return (
    <section aria-labelledby="stats-types" className="col gap-2.5">
      <h2 className="h2" id="stats-types">
        CA par type de revenu · {label}
      </h2>
      <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
        {now.types.map((type) => (
          <li key={type.label} className="card kpi">
            <span className="kpi-l row gap-1.5">
              <i
                aria-hidden
                className="inline-block size-2.5 shrink-0 rounded-full"
                style={{ background: type.color }}
              />
              {type.label}
            </span>
            <span className="kpi-v">
              {formatEuroRounded(type.amount)}
              {now.gross > 0 && (
                <span className="delta muted">{Math.round((type.amount / now.gross) * 100)} %</span>
              )}
            </span>
            <span className="hint">
              {type.count} facture{type.count > 1 ? 's' : ''}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function StatisticsChart({
  view,
  title,
  rows,
}: {
  view: StatisticsView;
  title: string;
  rows: PeriodStatistics[];
}) {
  return (
    <section data-slot="card" className="card" aria-labelledby="stats-chart">
      <div className="card-h flex-wrap">
        <h2 className="h2" id="stats-chart">
          {title}
        </h2>
        <span className="row flex-wrap gap-x-3.5 gap-y-1 text-[12.5px] text-muted-foreground">
          <span className="row gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px]" style={{ background: LABOR_FILL }} />
            Main d’œuvre / forfaits
          </span>
          <span className="row gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px]" style={{ background: PARTS_FILL }} />
            Pièces
          </span>
          {OTHER_REVENUE_TYPES.map(({ key, label, color }) => (
            <span key={key} className="row gap-1.5">
              <i className="inline-block size-2.5 rounded-[3px]" style={{ background: color }} />
              {label}
            </span>
          ))}
        </span>
      </div>
      <div className="card-b overflow-x-auto">
        <div className="min-w-[640px]">
          <BarChart
            // Le survol d'une colonne ne reste pas d'une période à l'autre
            key={rows[0]?.bucket}
            label={title}
            barWidth={BAR_WIDTH[view]}
            bars={rows.map((row) => ({
              key: row.bucket,
              label: bucketLabel(view, row.bucket),
              // 31 colonnes : pas la place d'un montant au-dessus de chacune
              valueLabel: view === 'mois' ? '' : compactAmount(grossRevenue(row)),
              title: bucketTitle(view, row.bucket),
              segments: [
                { value: row.labor_ht, fill: LABOR_FILL },
                { value: row.parts_ht, fill: PARTS_FILL },
                ...OTHER_REVENUE_TYPES.map(({ key, color }) => ({ value: row[key], fill: color })),
              ],
              details: [
                {
                  label: 'Main d’œuvre / forfaits',
                  value: formatEuroRounded(row.labor_ht),
                  fill: LABOR_FILL,
                },
                { label: 'Pièces', value: formatEuroRounded(row.parts_ht), fill: PARTS_FILL },
                { label: 'Marge pièces', value: formatEuroRounded(row.parts_margin_ht) },
                ...OTHER_REVENUE_TYPES.filter(({ key }) => row[key] !== 0).map(({ key, label, color }) => ({
                  label,
                  value: formatEuroRounded(row[key]),
                  fill: color,
                })),
                ...(row.credit_notes_ht > 0
                  ? [{ label: 'Avoirs', value: `−${formatEuroRounded(row.credit_notes_ht)}` }]
                  : []),
                {
                  label: `Total HT · ${row.invoice_count} facture${row.invoice_count > 1 ? 's' : ''}`,
                  value: formatEuroRounded(row.total_ht),
                  total: true,
                },
              ],
            }))}
          />
        </div>
      </div>
    </section>
  );
}

/** Détail par jour ou par mois, du plus récent au plus ancien. */
function PeriodTable({ view, rows }: { view: StatisticsView; rows: PeriodStatistics[] }) {
  const unit = view === 'annee' ? 'mois' : 'jour';
  return (
    <section data-slot="card" className="card tbl-wrap overflow-x-auto!" aria-label={`Détail par ${unit}`}>
      <table className="tbl dense">
        <thead>
          <tr>
            <th>{view === 'annee' ? 'Mois' : 'Jour'}</th>
            <th className="r">Factures</th>
            <th className="r">MO HT</th>
            <th className="r">Pièces HT</th>
            {OTHER_REVENUE_TYPES.map(({ key, short }) => (
              <th key={key} className="r">
                {short} HT
              </th>
            ))}
            <th className="r">Marge pièces</th>
            <th className="r">Avoirs HT</th>
            <th className="r">Total HT</th>
          </tr>
        </thead>
        <tbody>
          {[...rows].reverse().map((row) => (
            <tr key={row.bucket}>
              <td className="b first-letter:uppercase">{bucketTitle(view, row.bucket)}</td>
              <td className="r num">{row.invoice_count}</td>
              <td className="r num">{formatEuroRounded(row.labor_ht)}</td>
              <td className="r num">{formatEuroRounded(row.parts_ht)}</td>
              {OTHER_REVENUE_TYPES.map(({ key }) => (
                <td key={key} className="r num">
                  {row[key] === 0 ? '-' : formatEuroRounded(row[key])}
                </td>
              ))}
              <td className="r num">{formatEuroRounded(row.parts_margin_ht)}</td>
              <td className={cn('r num', row.credit_notes_ht > 0 && 'down')}>
                {row.credit_notes_ht > 0 ? `−${formatEuroRounded(row.credit_notes_ht)}` : '-'}
              </td>
              <td className="r num b">{formatEuroRounded(row.total_ht)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Vue Jour : une barre n'apprendrait rien, les factures et avoirs du jour sont listés. */
function DayDocuments({ documents }: { documents: PeriodDocument[] }) {
  if (documents.length === 0) return <p className="empty">Aucune facture ce jour-là.</p>;
  return (
    <section data-slot="card" className="card tbl-wrap overflow-x-auto!" aria-label="Factures du jour">
      <table className="tbl dense">
        <thead>
          <tr>
            <th>Facture</th>
            <th>Client</th>
            <th className="r">MO HT</th>
            <th className="r">Pièces HT</th>
            {OTHER_REVENUE_TYPES.map(({ key, short }) => (
              <th key={key} className="r">
                {short} HT
              </th>
            ))}
            <th className="r">Marge pièces</th>
            <th className="r">Total HT</th>
          </tr>
        </thead>
        <tbody>
          {documents.map((document) => (
            <tr key={`${document.is_credit_note}-${document.number}`}>
              <td className="b">
                <Link className="ul" to={`/factures/${document.invoice_id}`}>
                  {document.is_credit_note ? `Avoir ${document.number}` : document.number}
                </Link>
              </td>
              <td>{document.client_name ?? '-'}</td>
              <td className="r num">
                {document.is_credit_note ? '-' : formatEuroRounded(document.labor_ht)}
              </td>
              <td className="r num">
                {document.is_credit_note ? '-' : formatEuroRounded(document.parts_ht)}
              </td>
              {OTHER_REVENUE_TYPES.map(({ key }) => (
                <td key={key} className="r num">
                  {document[key] === 0 ? '-' : formatEuroRounded(document[key])}
                </td>
              ))}
              <td className="r num">
                {document.is_credit_note ? '-' : formatEuroRounded(document.parts_margin_ht)}
              </td>
              <td className={cn('r num b', document.is_credit_note && 'down')}>
                {formatEuroRounded(document.total_ht)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/** Statistiques : chiffre d'affaires d'un jour, d'une semaine, d'un mois (par défaut) ou d'une année. */
export function StatisticsPage() {
  const period = useStatisticsPeriod();
  const { view, day, today } = period;
  const range = viewRange(view, day);
  const compared = comparisonRange(view, day, today);
  const step = view === 'annee' ? 'month' : 'day';

  // `loaded` : la période des chiffres affichés, pour ne jamais les montrer sous le titre d'une autre
  const stats = useQuery({
    queryKey: ['reporting', 'statistics', view, range.from, compared.to],
    queryFn: async () => {
      const [rows, before, documents] = await Promise.all([
        fetchPeriodStatistics(range, step),
        fetchPeriodStatistics(compared, step),
        view === 'jour' ? fetchPeriodDocuments(range) : Promise.resolve<PeriodDocument[]>([]),
      ]);
      return { view, label: viewLabel(view, day), compared, rows, before, documents };
    },
    placeholderData: keepPreviousData,
  });
  const labor = useQuery({
    queryKey: ['reporting', 'labor-revenue', range.from, range.to],
    queryFn: async () => ({ label: viewLabel(view, day), rows: await fetchLaborRevenue(range) }),
    placeholderData: keepPreviousData,
  });

  const loaded = stats.data;
  const now = totals(loaded?.rows ?? []);
  const before = totals(loaded?.before ?? []);
  // Tableau : pas de mois à venir ; par jour, seulement ceux où il s'est passé quelque chose
  const shown = (loaded?.rows ?? []).filter(
    (row) =>
      row.bucket <= today && (loaded?.view === 'annee' || row.invoice_count > 0 || row.credit_notes_ht > 0),
  );

  return (
    <>
      <ReportingHeader />
      <StatisticsPeriodBar period={period} />

      {stats.isPending && <p className="text-muted-foreground">Chargement…</p>}
      {stats.isError && <p className="text-destructive">Impossible de charger les statistiques.</p>}

      {loaded && !stats.isError && (
        <div className={cn('contents', stats.isPlaceholderData && '[&>*]:opacity-60')}>
          <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
            <li className="card kpi">
              <span className="kpi-l">CA HT · {loaded.label}</span>
              <span className="kpi-v">{formatEuroRounded(now.total)}</span>
              <Evolution
                value={now.total}
                previous={before.total}
                label={comparisonLabel(loaded.view, loaded.compared)}
              />
            </li>
            <li className="card kpi">
              <span className="kpi-l">Main d’œuvre HT</span>
              <span className="kpi-v">{formatEuroRounded(now.labor)}</span>
              <Evolution value={now.labor} previous={before.labor} />
            </li>
            <li className="card kpi">
              <span className="kpi-l">Marge pièces</span>
              <span className="kpi-v">
                {formatEuroRounded(now.margin)}
                {now.parts > 0 && (
                  <span className="delta muted">{Math.round((now.margin / now.parts) * 100)} %</span>
                )}
              </span>
              <Evolution value={now.margin} previous={before.margin} />
            </li>
            <li className="card kpi">
              <span className="kpi-l">Factures émises</span>
              <span className="kpi-v">{now.invoices}</span>
              <Evolution value={now.invoices} previous={before.invoices} />
            </li>
          </ul>

          <RevenueTypes label={loaded.label} now={now} />

          {labor.data && labor.data.rows.length > 0 && (
            <section aria-labelledby="stats-labor" className="col gap-2.5">
              <h2 className="h2" id="stats-labor">
                CA main d’œuvre par catégorie · {labor.data.label}
              </h2>
              <ul className="grid grid-cols-2 gap-3.5 xl:grid-cols-4">
                {labor.data.rows.map((item, index) => (
                  <li key={item.rate_id} className="card kpi">
                    <span className="kpi-l row gap-1.5">
                      <i
                        aria-hidden
                        className="inline-block size-2.5 rounded-full bg-(--c)"
                        style={{ '--c': laborColor(item, index) } as CSSProperties}
                      />
                      Main d’œuvre {item.label}
                    </span>
                    <span className="kpi-v">{formatEuroRounded(item.amount_ht)}</span>
                    <span className="hint">{decimalText(item.hours)} h facturées</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {loaded.view === 'jour' ? (
            <DayDocuments documents={loaded.documents} />
          ) : (
            <>
              <StatisticsChart
                view={loaded.view}
                title={`Chiffre d’affaires HT par ${loaded.view === 'annee' ? 'mois' : 'jour'} · ${loaded.label}`}
                rows={loaded.rows}
              />
              {shown.length > 0 ? (
                <PeriodTable view={loaded.view} rows={shown} />
              ) : (
                <p className="empty">Aucune facture sur cette période.</p>
              )}
            </>
          )}
          <p className="hint">
            Pièces : pièces, consommables et sous-traitance refacturés. Parking : contrats et frais de
            stationnement. Location : contrats de location et leurs frais. Les avoirs sont déduits du total, à
            la date de leur émission, pas de chaque type. Les factures reprises de l’ancienne appli sans
            détail sont comptées en main d’œuvre.
          </p>
        </div>
      )}
    </>
  );
}
