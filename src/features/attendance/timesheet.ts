import type { CsvCell } from '@/lib/csv';

/** Journée de pointage (vue v_daily_attendance). */
export interface AttendanceDayRow {
  technician_id: string;
  work_date: string;
  worked_seconds: number;
  overtime_seconds: number;
  late_minutes: number;
  anomalies: number;
}

export interface LeaveRange {
  technician_id: string;
  starts_on: string;
  ends_on: string;
  /** Absence de quelques heures : heure de début (vide : journée entière). */
  start_time?: string | null;
}

/** Jour travaillé d'une fiche (technician_schedule) : sert aux absences non justifiées. */
export interface ScheduleDay {
  technician_id: string;
  day: string;
  scheduled: boolean;
  clock_required: boolean;
}

export interface WeekTotal {
  week: string;
  seconds: number;
  overtimeSeconds: number;
}

export interface MonthTotal {
  seconds: number;
  overtimeSeconds: number;
  daysWorked: number;
  lates: number;
  lateMinutes: number;
  /** Congés validés, plus les jours travaillés sans badgeage ni congé (absences non justifiées). */
  absenceDays: number;
  /** Dont jours travaillés sans badgeage ni congé. */
  unexcusedDays: number;
  anomalies: number;
}

export interface Timesheet {
  weeks: WeekTotal[];
  total: MonthTotal;
}

const parseDay = (iso: string) => new Date(`${iso}T12:00:00`);
const toIso = (date: Date) =>
  `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** Semaine ISO « 2026-S41 » (comme l'ancienne appli). */
export function isoWeekKey(iso: string): string {
  const date = parseDay(iso);
  const target = new Date(Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()));
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
  return `${target.getUTCFullYear()}-S${String(week).padStart(2, '0')}`;
}

/** Jours du mois « AAAA-MM ». */
export function monthDays(month: string): string[] {
  const days: string[] = [];
  for (const day = parseDay(`${month}-01`); toIso(day).startsWith(month); day.setDate(day.getDate() + 1)) {
    days.push(toIso(day));
  }
  return days;
}

/**
 * Relevé mensuel d'un technicien : heures et heures sup. (après 18h30) par semaine,
 * jours travaillés, retards, jours d'absence (jours travaillés de la fiche seulement), oublis de badge.
 * Avec les jours travaillés de la fiche : un jour travaillé passé sans badgeage ni congé compte aussi
 * comme une absence (compte qui badge seulement).
 */
export function computeTimesheet(
  technicianId: string,
  month: string,
  rows: AttendanceDayRow[],
  leaves: LeaveRange[],
  schedule: ScheduleDay[] = [],
  today = '9999-12-31',
): Timesheet {
  const weeks = new Map<string, WeekTotal>();
  const total: MonthTotal = {
    seconds: 0,
    overtimeSeconds: 0,
    daysWorked: 0,
    lates: 0,
    lateMinutes: 0,
    absenceDays: 0,
    unexcusedDays: 0,
    anomalies: 0,
  };
  const scheduled = new Map(
    schedule.filter((item) => item.technician_id === technicianId).map((item) => [item.day, item]),
  );
  const byDay = new Map(
    rows.filter((row) => row.technician_id === technicianId).map((row) => [row.work_date, row]),
  );
  const myLeaves = leaves.filter((leave) => leave.technician_id === technicianId);

  for (const day of monthDays(month)) {
    const key = isoWeekKey(day);
    const week = weeks.get(key) ?? { week: key, seconds: 0, overtimeSeconds: 0 };
    weeks.set(key, week);
    const row = byDay.get(day);
    if (row) {
      week.seconds += row.worked_seconds;
      week.overtimeSeconds += row.overtime_seconds;
      total.seconds += row.worked_seconds;
      total.overtimeSeconds += row.overtime_seconds;
      total.anomalies += row.anomalies;
      total.daysWorked += 1;
      if (row.late_minutes > 0) {
        total.lates += 1;
        total.lateMinutes += row.late_minutes;
      }
    }
    const onLeave = myLeaves.some((leave) => leave.starts_on <= day && leave.ends_on >= day);
    // Absence de quelques heures : la personne travaille le reste du jour, ce n'est pas un jour d'absence
    const onFullDayLeave = myLeaves.some(
      (leave) => !leave.start_time && leave.starts_on <= day && leave.ends_on >= day,
    );
    const plan = scheduled.get(day);
    // Congé : seulement les jours qui auraient été travaillés (ni repos, ni férié, ni semaine d'école)
    if (onFullDayLeave && (plan ? plan.scheduled : parseDay(day).getDay() !== 0)) {
      total.absenceDays += 1;
    }
    if (!row && !onLeave && day < today && plan?.scheduled && plan.clock_required) {
      total.absenceDays += 1;
      total.unexcusedDays += 1;
    }
  }
  return { weeks: [...weeks.values()], total };
}

export const TIMESHEET_CSV_HEADERS = [
  'Mois',
  'Technicien',
  'Semaine',
  'Heures travaillées',
  'Heures sup. après 18h30',
  'Jours travaillés',
  'Retards',
  'Minutes de retard',
  'Jours d’absence',
  'Oublis de badge',
  'Solde de congés (j)',
];

const hours = (seconds: number) => Math.round((seconds / 3600) * 100) / 100;

/** Solde de congés en jours : « 7,75 » ; vide sans solde saisi. */
export function formatLeaveBalance(balance: number | null): string {
  return balance === null ? '' : balance.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
}

/**
 * Lignes du CSV de paie : une par semaine, puis le total du mois (colonnes de l'ancienne appli),
 * avec le solde de congés au dernier jour du mois.
 */
export function timesheetCsvRows(
  month: string,
  sheets: { name: string; timesheet: Timesheet; leaveBalance?: number | null }[],
): CsvCell[][] {
  return sheets.flatMap(({ name, timesheet: { weeks, total }, leaveBalance }) => [
    ...weeks.map((week) => [
      month,
      name,
      week.week,
      hours(week.seconds),
      hours(week.overtimeSeconds),
      '',
      '',
      '',
      '',
      '',
      '',
    ]),
    [
      month,
      name,
      'TOTAL MOIS',
      hours(total.seconds),
      hours(total.overtimeSeconds),
      String(total.daysWorked),
      String(total.lates),
      String(total.lateMinutes),
      String(total.absenceDays),
      String(total.anomalies),
      formatLeaveBalance(leaveBalance ?? null),
    ],
  ]);
}
