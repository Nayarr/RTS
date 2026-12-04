import { ChevronLeft, ChevronRight } from 'lucide-react';
import { FilterChips } from '@/components/ListControls';
import { Button } from '@/components/ui/button';
import { addDays } from '@/features/planning/domain';
import { todayIso } from '@/features/repair-orders/schemas';
import { PERIOD_LABELS, type Period } from './analysis';
import { isIsoDay } from './use-period';

/** « vendredi 27 novembre » pour un jour AAAA-MM-JJ. */
const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString('fr-FR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'UTC',
  });

/** Jour de la vue « Jour » : veille, lendemain (jamais après aujourd'hui), calendrier, aujourd'hui. */
function DayPicker({ day, onChange }: { day: string; onChange: (day: string) => void }) {
  const today = todayIso();
  return (
    <div className="row flex-wrap items-center gap-1.5" role="group" aria-label="Jour affiché">
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="Jour précédent"
        onClick={() => onChange(addDays(day, -1))}
      >
        <ChevronLeft />
      </Button>
      <input
        type="date"
        className="inp h-[30px] w-auto py-0"
        aria-label="Jour"
        value={day}
        max={today}
        onChange={(event) => isIsoDay(event.target.value) && onChange(event.target.value)}
      />
      <Button
        variant="outline"
        size="icon-sm"
        aria-label="Jour suivant"
        disabled={day >= today}
        onClick={() => onChange(addDays(day, 1))}
      >
        <ChevronRight />
      </Button>
      <span className="hint first-letter:uppercase">{dayLabel(day)}</span>
      {day !== today && (
        <Button variant="ghost" size="sm" onClick={() => onChange(today)}>
          Aujourd’hui
        </Button>
      )}
    </div>
  );
}

export function PeriodFilter({
  periods,
  value,
  onChange,
  day,
  onDayChange,
}: {
  periods: Period[];
  value: Period;
  onChange: (period: Period) => void;
  /** Jour de la vue « Jour » et son changement : sélecteur affiché quand « Jour » est choisi. */
  day?: string;
  onDayChange?: (day: string) => void;
}) {
  return (
    <div className="row flex-wrap items-center gap-3">
      <FilterChips
        label="Période"
        value={value}
        onChange={onChange}
        options={periods.map((period) => ({ value: period, label: PERIOD_LABELS[period] }))}
      />
      {value === 'jour' && day && onDayChange && <DayPicker day={day} onChange={onDayChange} />}
    </div>
  );
}
