import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';
import { isAbsentDay } from '@/features/attendance/api';
import { type LeaveType, type UnexcusedAbsence, unexcusedAbsences } from './domain';

export type LeaveRequest = Tables<'leave_requests'> & { technician_name: string };

/** Congés et absences non supprimés de toute l'équipe (écran de la direction et du comptable). */
export async function fetchLeaveRequests(): Promise<LeaveRequest[]> {
  const { data, error } = await supabase
    .from('leave_requests')
    .select('*, technician:technicians(display_name)')
    .eq('is_deleted', false)
    .order('starts_on', { ascending: false })
    .limit(300);
  if (error) throw error;
  return data.map(({ technician, ...leave }) => ({ ...leave, technician_name: technician.display_name }));
}

/** Congés et absences de la personne connectée : le bureau et le comptable lisent aussi ceux des autres. */
export async function fetchMyLeaveRequests(): Promise<LeaveRequest[]> {
  // Vide pour un compte sans fiche active
  const { data: technicianId, error: technicianError } = await supabase.rpc('current_technician_id');
  if (technicianError) throw technicianError;
  if (!technicianId) return [];
  const { data, error } = await supabase
    .from('leave_requests')
    .select('*, technician:technicians(display_name)')
    .eq('is_deleted', false)
    .eq('technician_id', technicianId)
    .order('starts_on', { ascending: false })
    .limit(300);
  if (error) throw error;
  return data.map(({ technician, ...leave }) => ({ ...leave, technician_name: technician.display_name }));
}

/** Toutes les fiches actives, au planning ou non (comptable, réception) : chacune peut avoir une absence. */
export async function fetchLeavePeople(): Promise<{ id: string; display_name: string }[]> {
  const { data, error } = await supabase
    .from('technicians')
    .select('id, display_name')
    .eq('is_active', true)
    .order('sort_order')
    .order('display_name');
  if (error) throw error;
  return data;
}

/** Profondeur des absences non justifiées affichées dans « Passées ». */
export const UNEXCUSED_DAYS_BACK = 60;

const shiftDay = (iso: string, days: number) => {
  const date = new Date(`${iso}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/**
 * Absences non justifiées des 60 derniers jours (aujourd'hui compris une fois la tolérance d'arrivée
 * passée) : jours travaillés sans badgeage ni absence validée, comme le badge « Absent » des pointages.
 */
export async function fetchUnexcusedAbsences(
  today: string,
  now = new Date(),
): Promise<(UnexcusedAbsence & { technician_name: string })[]> {
  const from = shiftDay(today, -UNEXCUSED_DAYS_BACK);
  const [technicians, schedule, attendance, leaves, settings] = await Promise.all([
    supabase.from('technicians').select('id, display_name').eq('is_active', true),
    supabase.rpc('technician_schedule', { p_from: from, p_to: today }),
    supabase
      .from('v_daily_attendance')
      .select('technician_id, work_date')
      .gte('work_date', from)
      .lte('work_date', today),
    supabase
      .from('leave_requests')
      .select('technician_id, starts_on, ends_on')
      .eq('status', 'approved')
      .eq('is_deleted', false)
      .lte('starts_on', today)
      .gte('ends_on', from),
    supabase.from('app_settings').select('late_tolerance').maybeSingle(),
  ]);
  for (const result of [technicians, schedule, attendance, leaves, settings])
    if (result.error) throw result.error;
  const names = new Map((technicians.data ?? []).map((row) => [row.id, row.display_name]));
  const lateTolerance = settings.data?.late_tolerance ?? '09:05';
  const badged = (attendance.data ?? []).flatMap((row) =>
    row.technician_id && row.work_date
      ? [{ technician_id: row.technician_id, work_date: row.work_date }]
      : [],
  );
  const missed = (day: string) =>
    isAbsentDay(
      { scheduled: true, clockRequired: true, hasEvents: false, onLeave: false },
      day,
      today,
      lateTolerance,
      now,
    );
  return unexcusedAbsences(schedule.data ?? [], badged, leaves.data ?? [], missed).flatMap((absence) => {
    const name = names.get(absence.technician_id);
    return name ? [{ ...absence, technician_name: name }] : [];
  });
}

export interface LeaveInput {
  /** Absent quand la personne connectée demande pour elle-même. */
  technician_id: string | null;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  /** Absence de quelques heures (un seul jour) ; vides pour des jours entiers. */
  start_time?: string | null;
  end_time?: string | null;
  comment: string;
}

/** Demande (en attente) ou absence saisie par la direction (validée d'office). */
export async function saveLeaveRequest(input: LeaveInput) {
  const { error } = await supabase.rpc('save_leave_request', {
    p_technician_id: input.technician_id ?? undefined,
    p_leave_type: input.leave_type,
    p_starts_on: input.starts_on,
    p_ends_on: input.ends_on,
    p_comment: input.comment,
    p_start_time: input.start_time ?? undefined,
    p_end_time: input.end_time ?? undefined,
  });
  if (error) throw error;
}

export async function decideLeaveRequest(id: string, approve: boolean) {
  const { error } = await supabase.rpc('decide_leave_request', { p_id: id, p_approve: approve });
  if (error) throw error;
}

export async function deleteLeaveRequest(id: string) {
  const { error } = await supabase.rpc('delete_leave_request', { p_id: id });
  if (error) throw error;
}
