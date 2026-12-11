import { useSearchParams } from 'react-router';
import { addDays, mondayOf } from '@/features/planning/domain';
import { todayIso } from '@/features/repair-orders/schemas';
import { isIsoDay } from './use-period';

/** Vues des statistiques : période calendaire entière, que l'on remonte dans le temps. */
export type StatisticsView = 'jour' | 'semaine' | 'mois' | 'annee';

export const STATISTICS_VIEWS: { value: StatisticsView; label: string }[] = [
  { value: 'jour', label: 'Jour' },
  { value: 'semaine', label: 'Semaine' },
  { value: 'mois', label: 'Mois' },
  { value: 'annee', label: 'Année' },
];

/** Retour à la période du jour. */
export const CURRENT_LABELS: Record<StatisticsView, string> = {
  jour: 'Aujourd’hui',
  semaine: 'Cette semaine',
  mois: 'Ce mois-ci',
  annee: 'Cette année',
};

/** Du premier jour (inclus) au dernier (exclu). */
export interface DayRange {
  from: string;
  to: string;
}

const firstOfMonth = (year: number, month: number) =>
  new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
const parts = (day: string) => ({ year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) - 1 });

/** Période entière qui contient ce jour. */
export function viewRange(view: StatisticsView, day: string): DayRange {
  const { year, month } = parts(day);
  switch (view) {
    case 'jour':
      return { from: day, to: addDays(day, 1) };
    case 'semaine':
      return { from: mondayOf(day), to: addDays(mondayOf(day), 7) };
    case 'mois':
      return { from: firstOfMonth(year, month), to: firstOfMonth(year, month + 1) };
    case 'annee':
      return { from: `${year}-01-01`, to: `${year + 1}-01-01` };
  }
}

/** Premier jour de la période d'avant (-1) ou d'après (+1). */
export function shiftDay(view: StatisticsView, day: string, by: -1 | 1): string {
  const { from, to } = viewRange(view, day);
  return by === 1 ? to : viewRange(view, addDays(from, -1)).from;
}

/**
 * Période de comparaison : la précédente ; pour une période en cours, arrêtée au même point
 * (1er au 11 novembre face au 1er au 11 décembre). Un jour se compare au même jour de la semaine d'avant.
 */
export function comparisonRange(view: StatisticsView, day: string, today: string): DayRange {
  if (view === 'jour') return { from: addDays(day, -7), to: addDays(day, -6) };
  const { from, to } = viewRange(view, day);
  const previous = viewRange(view, addDays(from, -1));
  if (today < from || addDays(today, 1) >= to) return previous;
  if (view === 'annee') {
    // Même jour de l'année d'avant (29 février : le 28)
    const day29 = today.slice(5) === '02-29';
    const same = `${Number(today.slice(0, 4)) - 1}-${day29 ? '02-28' : today.slice(5)}`;
    return { from: previous.from, to: addDays(same, 1) };
  }
  const elapsed = Math.round((Date.parse(today) - Date.parse(from)) / 86_400_000) + 1;
  const stop = addDays(previous.from, elapsed);
  return { from: previous.from, to: stop < previous.to ? stop : previous.to };
}

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('fr-FR', { ...options, timeZone: 'UTC' });

/** « décembre 2026 », « du 7 déc. au 13 déc. 2026 », « vendredi 11 décembre 2026 », « 2026 ». */
export function viewLabel(view: StatisticsView, day: string): string {
  const { from, to } = viewRange(view, day);
  switch (view) {
    case 'jour':
      return format(day, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    case 'semaine':
      return `du ${format(from, { day: 'numeric', month: 'short' })} au ${format(addDays(to, -1), { day: 'numeric', month: 'short', year: 'numeric' })}`;
    case 'mois':
      return format(from, { month: 'long', year: 'numeric' });
    case 'annee':
      return from.slice(0, 4);
  }
}

/** « par rapport à la période du 1 nov. au 11 nov. » : ce à quoi la période est comparée. */
export function comparisonLabel(view: StatisticsView, range: DayRange): string {
  const last = addDays(range.to, -1);
  if (view === 'jour') return `au ${format(range.from, { weekday: 'long', day: 'numeric', month: 'short' })}`;
  const whole = viewRange(view, range.from).to === range.to;
  if (whole && view === 'mois') return `à ${format(range.from, { month: 'long' })}`;
  if (whole && view === 'annee') return `à ${range.from.slice(0, 4)}`;
  const year = view === 'annee' ? ({ year: 'numeric' } as const) : {};
  return `à la période du ${format(range.from, { day: 'numeric', month: 'short' })} au ${format(last, { day: 'numeric', month: 'short', ...year })}`;
}

/** Évolution en %, ou null sans point de comparaison. */
export const evolution = (value: number, previous: number) =>
  previous > 0 ? Math.round(((value - previous) / previous) * 100) : null;

/** Sous une barre : « lun. 7 » (semaine), « 7 » (mois), « déc. » (année). */
export function bucketLabel(view: StatisticsView, bucket: string): string {
  if (view === 'annee') return format(bucket, { month: 'short' });
  if (view === 'semaine') return format(bucket, { weekday: 'short', day: 'numeric' });
  return String(Number(bucket.slice(8, 10)));
}

/** Titre d'une ligne ou d'une colonne : « lundi 7 décembre » ou « décembre 2026 ». */
export const bucketTitle = (view: StatisticsView, bucket: string) =>
  view === 'annee'
    ? format(bucket, { month: 'long', year: 'numeric' })
    : format(bucket, { weekday: 'long', day: 'numeric', month: 'long' });

/** Vue et jour choisis, gardés dans l'adresse (`?vue=` et `&jour=`) : le mois en cours par défaut. */
export function useStatisticsPeriod() {
  const [params, setParams] = useSearchParams();
  const today = todayIso();
  const view = STATISTICS_VIEWS.find((item) => item.value === params.get('vue'))?.value ?? 'mois';
  const asked = params.get('jour');
  const day = isIsoDay(asked) && asked <= today ? asked : today;
  const write = (nextView: StatisticsView, nextDay: string) => {
    const current = nextDay >= viewRange(nextView, today).from;
    setParams(
      {
        ...(nextView !== 'mois' && { vue: nextView }),
        // Un jour précis se garde tel quel ; la période en cours suit la date du jour
        ...(!current && { jour: nextDay }),
      },
      { replace: true },
    );
  };
  return {
    view,
    day,
    today,
    isCurrent: day >= viewRange(view, today).from,
    setView: (next: StatisticsView) => write(next, day),
    previous: () => write(view, shiftDay(view, day, -1)),
    next: () => write(view, shiftDay(view, day, 1)),
    reset: () => write(view, today),
  };
}
