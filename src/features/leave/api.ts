import { supabase } from '@/lib/supabase';
import type { Tables } from '@/types/database';
import type { LeaveType } from './domain';

export type LeaveRequest = Tables<'leave_requests'> & { technician_name: string };

/** Congés et absences non supprimés (le technicien ne reçoit que les siens). */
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

export interface LeaveInput {
  /** Absent pour la demande du technicien lui-même. */
  technician_id: string | null;
  leave_type: LeaveType;
  starts_on: string;
  ends_on: string;
  /** Absence de quelques heures (un seul jour) ; vides pour des jours entiers. */
  start_time?: string | null;
  end_time?: string | null;
  comment: string;
}

/** Demande (technicien, en attente) ou absence saisie par la direction (validée d'office). */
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
