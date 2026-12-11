import { ChevronLeft, ChevronRight } from 'lucide-react';
import { FilterChips } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { CURRENT_LABELS, STATISTICS_VIEWS, viewLabel, type useStatisticsPeriod } from './statistics-period';

/** Vue (jour, semaine, mois, année) et navigation dans le temps, jamais dans le futur. */
export function StatisticsPeriodBar({ period }: { period: ReturnType<typeof useStatisticsPeriod> }) {
  return (
    <div className="row flex-wrap items-center gap-3">
      <FilterChips label="Vue" value={period.view} onChange={period.setView} options={STATISTICS_VIEWS} />
      <div className="row flex-wrap items-center gap-1.5" role="group" aria-label="Période affichée">
        <Button variant="outline" size="icon-sm" aria-label="Période précédente" onClick={period.previous}>
          <ChevronLeft />
        </Button>
        <b className="min-w-32 px-1 text-center text-sm first-letter:uppercase" aria-live="polite">
          {viewLabel(period.view, period.day)}
        </b>
        <Button
          variant="outline"
          size="icon-sm"
          aria-label="Période suivante"
          disabled={period.isCurrent}
          onClick={period.next}
        >
          <ChevronRight />
        </Button>
        {!period.isCurrent && (
          <Button variant="ghost" size="sm" onClick={period.reset}>
            {CURRENT_LABELS[period.view]}
          </Button>
        )}
      </div>
    </div>
  );
}
