import { useSearchParams } from 'react-router';
import { todayIso } from '@/features/repair-orders/schemas';
import type { Period } from './analysis';

/** Date au format AAAA-MM-JJ qui existe vraiment (pas de 31/02). */
export function isIsoDay(value: string | null): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T12:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

/**
 * Période choisie, gardée dans l'adresse (`?periode=`), et jour de la vue « Jour » (`&jour=`, absent pour
 * aujourd'hui) : jamais après aujourd'hui.
 */
export function usePeriod(periods: Period[], fallback: Period) {
  const [params, setParams] = useSearchParams();
  const today = todayIso();
  const current = periods.find((period) => period === params.get('periode')) ?? fallback;
  const asked = params.get('jour');
  const day = isIsoDay(asked) && asked <= today ? asked : today;
  const write = (period: Period, nextDay: string) =>
    setParams(
      period === 'jour' && nextDay !== today ? { periode: period, jour: nextDay } : { periode: period },
      { replace: true },
    );
  const setPeriod = (period: Period) => write(period, day);
  const setDay = (nextDay: string) => write('jour', nextDay > today ? today : nextDay);
  return [current, setPeriod, day, setDay] as const;
}
