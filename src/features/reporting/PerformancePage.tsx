import type { CSSProperties } from 'react';
import { useQuery } from '@tanstack/react-query';
import { initials } from '@/app/nav';
import { formatDate } from '@/features/repair-orders/constants';
import { todayIso } from '@/features/repair-orders/schemas';
import { cn } from '@/lib/utils';
import {
  periodRange,
  scoreTechnicians,
  scoreTone,
  technicianNetRevenue,
  technicianRevenue,
  type Period,
  type TechnicianScore,
} from './analysis';
import { fetchTechnicianPerformance, fetchTechnicianSalaries, type TechnicianSalary } from './api';
import { formatEuroRounded } from './domain';
import { PeriodFilter } from './PeriodFilter';
import { ReportingHeader } from './ReportingTabs';
import { usePeriod } from './use-period';

const PERIODS: Period[] = ['jour', 'semaine', 'mois', 'tout'];
const TONE_BADGE = { good: 's-ok', warning: 's-warn', bad: 's-bad', neutral: 's-grey' } as const;

const percent = (value: number | null) => (value === null ? '-' : `${Math.round(value)} %`);
const hours = (value: number | null) =>
  value === null ? '-' : `${value.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`;

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="col gap-0.5 rounded-[7px] border bg-head px-3.5 py-3">
      <span className="hint">{label}</span>
      <b className="num font-display text-[22px] leading-[1.1]">{value}</b>
    </div>
  );
}

/** Marge de l'employé : CA net − salaire de la période. Sans salaire saisi, pas de marge. */
function MarginBand({ tech, salary }: { tech: TechnicianScore; salary: TechnicianSalary | undefined }) {
  if (!salary) return <p className="hint">Marge : salaire à saisir dans Équipe › Comptes et rôles.</p>;
  const net = technicianNetRevenue(tech);
  const margin = net - salary.salary_cost;
  return (
    <div className="col gap-1">
      <dl
        aria-label="Marge"
        className={cn(
          'flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg px-4 py-3',
          margin < 0 ? 'bg-destructive/10' : 'bg-primary/10',
        )}
      >
        <div className="col gap-0.5">
          <dt className="hint">CA net</dt>
          <dd className="num font-display text-[22px] leading-[1.1] font-bold">{formatEuroRounded(net)}</dd>
        </div>
        <span aria-hidden className="muted text-lg">
          −
        </span>
        <div className="col gap-0.5">
          <dt className="hint">Salaire</dt>
          <dd className="num font-display text-[22px] leading-[1.1] font-bold">
            {formatEuroRounded(salary.salary_cost)}
          </dd>
        </div>
        <span aria-hidden className="muted text-lg">
          =
        </span>
        <div className="col gap-0.5">
          <dt className="hint">Marge</dt>
          <dd
            className={cn(
              'num font-display text-[22px] leading-[1.1] font-bold',
              margin < 0 ? 'text-destructive' : 'text-primary',
            )}
          >
            {formatEuroRounded(margin)}
          </dd>
        </div>
      </dl>
      {!salary.complete && (
        <p className="hint">
          {salary.counted_from
            ? `Salaire compté à partir du ${formatDate(salary.counted_from)} seulement.`
            : 'Aucun salaire sur cette période.'}
        </p>
      )}
    </div>
  );
}

function TechnicianCard({
  tech,
  day,
  salary,
  salariesReady,
}: {
  tech: TechnicianScore;
  day: boolean;
  salary: TechnicianSalary | undefined;
  salariesReady: boolean;
}) {
  const tone = scoreTone(tech.score);
  return (
    <article aria-label={tech.name} className="card">
      <div className="card-h">
        <span className="who">
          <span className="av" style={{ '--c': tech.color ?? '#6B7280' } as CSSProperties}>
            {initials(tech.name)}
          </span>
          <b className="text-base">{tech.name}</b>
        </span>
        <span className={cn('badge lg', TONE_BADGE[tone])}>
          {tech.score === null ? '-' : Math.round(tech.score)}
          <span className="font-normal opacity-80">/100</span>
        </span>
      </div>
      {salariesReady && (
        <div className="px-[18px] pt-4">
          <MarginBand tech={tech} salary={salary} />
        </div>
      )}
      <div className="card-b grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Figure label="CA MO" value={formatEuroRounded(tech.labor_ht)} />
        <Figure label="Ventes (marge)" value={formatEuroRounded(tech.sales_margin_ht)} />
        <Figure label="CA total" value={formatEuroRounded(technicianRevenue(tech))} />
        <Figure
          label="SAV causés"
          value={
            tech.sav_count > 0 || tech.sav_hours > 0
              ? `${tech.sav_count} · ${tech.sav_hours.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} h`
              : '0'
          }
        />
        <Figure label="Coût des SAV" value={formatEuroRounded(-tech.sav_cost_ht)} />
        <Figure label="CA net" value={formatEuroRounded(technicianNetRevenue(tech))} />
        <Figure label="OR facturés" value={String(tech.ro_count)} />
        <Figure label="Rendement" value={percent(tech.efficiency)} />
        <Figure label="Occupation" value={percent(tech.occupancy)} />
        <Figure
          label="Précision estim."
          value={
            tech.estimate_deviation_percent === null
              ? '-'
              : `${Math.round(100 - Math.min(100, tech.estimate_deviation_percent))} %`
          }
        />
        <Figure
          label="Délai moyen"
          value={
            tech.average_lead_days === null
              ? '-'
              : `${tech.average_lead_days.toLocaleString('fr-FR', { maximumFractionDigits: 1 })} j`
          }
        />
        {day && (
          <>
            <Figure label="Heures badgées" value={hours(tech.worked_hours)} />
            <Figure label="Présence" value={hours(tech.presence_hours)} />
          </>
        )}
      </div>
    </article>
  );
}

/** Performance des techniciens : note sur 100 et indicateurs détaillés. */
export function PerformancePage() {
  const [period, setPeriod, day, setDay] = usePeriod(PERIODS, 'mois');
  const range = periodRange(period, todayIso(), day);
  const performance = useQuery({
    queryKey: ['reporting', 'performance', range],
    queryFn: () => fetchTechnicianPerformance(range),
  });
  const salaries = useQuery({
    queryKey: ['reporting', 'salaries', range],
    queryFn: () => fetchTechnicianSalaries(range),
  });
  const technicians = scoreTechnicians(performance.data ?? []);

  return (
    <>
      <ReportingHeader />
      <PeriodFilter periods={PERIODS} value={period} onChange={setPeriod} day={day} onDayChange={setDay} />

      {performance.isPending && <p className="text-muted-foreground">Chargement…</p>}
      {performance.isError && <p className="text-destructive">Impossible de charger la performance.</p>}
      {salaries.isError && <p className="text-destructive">Impossible de charger les salaires.</p>}
      {performance.isSuccess && technicians.length === 0 && <p className="empty">Aucun technicien actif.</p>}

      <ul className="grid gap-4 lg:grid-cols-2">
        {technicians.map((tech) => (
          <li key={tech.technician_id}>
            <TechnicianCard
              tech={tech}
              day={period === 'jour'}
              salary={salaries.data?.find((item) => item.technician_id === tech.technician_id)}
              salariesReady={salaries.isSuccess}
            />
          </li>
        ))}
      </ul>
      <p className="hint">
        Chaque ligne de facture compte pour le salarié indiqué dessus : main d’œuvre dans le CA MO, pièces,
        fournitures et recyclage, sous-traitance pour leur marge (vente − achat) dans les ventes. CA total =
        CA MO + ventes. SAV causés : OR de reprise dont il est responsable, le temps passé par le collègue (au
        taux horaire) et le prix d’achat des pièces forment leur coût ; CA net = CA total − coût des SAV.
        Marge = CA net − salaire, compté jour par jour sur la période affichée (un mois entier : le salaire du
        mois). Le temps passé sur un SAV ne pénalise pas celui qui le fait. Rendement = heures facturées ÷
        heures badgées. Occupation = heures badgées ÷ heures de présence (pointage). Précision = 100 % quand
        le temps badgé par le technicien de l’OR égale son estimation, 50 % quand l’un vaut le double de
        l’autre (moyenne de ses OR facturés). Délai = de l’ouverture de l’OR à sa facture. Note : rendement 35
        %, occupation 25 %, CA total 25 %, précision 15 %.
      </p>
    </>
  );
}
