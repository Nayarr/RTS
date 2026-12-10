import { invokeFunction } from '@/lib/functions';
import { supabase } from '@/lib/supabase';
import type { AppRole } from '@/features/auth/roles';
import type { CreateAccountInput, ScheduleException, TeamMember, TechnicianSettings } from './types';

/** Appelle l'Edge Function admin-users (gestion des comptes, clé secrète côté serveur). */
const invokeAdminUsers = <T>(body: Record<string, unknown>) => invokeFunction<T>('admin-users', body);

export async function fetchTeam(): Promise<TeamMember[]> {
  const [profiles, technicians, pins, salaries] = await Promise.all([
    supabase.from('profiles').select('*').order('full_name'),
    supabase.from('technicians').select('*'),
    supabase.rpc('technician_pin_status'),
    supabase
      .from('employee_salaries')
      .select('id, profile_id, monthly_cost, starts_on')
      .order('starts_on', { ascending: false }),
  ]);
  if (profiles.error) throw profiles.error;
  if (technicians.error) throw technicians.error;
  if (pins.error) throw pins.error;
  if (salaries.error) throw salaries.error;

  return profiles.data.map((profile) => {
    const technician = technicians.data.find((t) => t.profile_id === profile.id) ?? null;
    const pin = technician ? pins.data.find((p) => p.technician_id === technician.id) : undefined;
    return {
      ...profile,
      technician,
      pinSetAt: pin?.set_at ?? null,
      salaries: salaries.data
        .filter((salary) => salary.profile_id === profile.id)
        .map(({ id, monthly_cost, starts_on }) => ({ id, monthly_cost, starts_on })),
    };
  });
}

export function createAccount(input: CreateAccountInput) {
  return invokeAdminUsers<{ user_id: string; invited: boolean }>({
    action: 'create',
    ...input,
    redirect_to: `${window.location.origin}/mot-de-passe/nouveau`,
  });
}

export function setAccountActive(userId: string, active: boolean) {
  return invokeAdminUsers<{ user_id: string; active: boolean }>({
    action: 'set_active',
    user_id: userId,
    active,
  });
}

/** Nom et rôles du compte ; la base garde le rôle actif s'il reste attribué (sinon la vue d'ouverture). */
export async function updateProfile(
  id: string,
  patch: { full_name: string; roles: AppRole[]; home_role: AppRole | null },
) {
  const { error } = await supabase.from('profiles').update(patch).eq('id', id);
  if (error) throw error;
}

/** Salaire à partir d'une date : remplace celui déjà saisi à cette date. */
export async function saveSalary(profileId: string, monthlyCost: number, startsOn: string) {
  const { error } = await supabase
    .from('employee_salaries')
    .upsert(
      { profile_id: profileId, monthly_cost: monthlyCost, starts_on: startsOn },
      { onConflict: 'profile_id,starts_on' },
    );
  if (error) throw error;
}

export async function deleteSalary(id: string) {
  const { error } = await supabase.from('employee_salaries').delete().eq('id', id);
  if (error) throw error;
}

/** Crée ou met à jour la fiche technicien d'un compte. */
export async function saveTechnician(
  profileId: string,
  technicianId: string | null,
  settings: TechnicianSettings,
) {
  const { error } = technicianId
    ? await supabase.from('technicians').update(settings).eq('id', technicianId)
    : await supabase.from('technicians').insert({ ...settings, profile_id: profileId });
  if (error) throw error;
}

/** Présences en plus d'un technicien (alternant pendant les vacances…), à venir et en cours d'abord. */
export async function fetchScheduleExceptions(technicianId: string): Promise<ScheduleException[]> {
  const { data, error } = await supabase
    .from('technician_schedule_exceptions')
    .select('*')
    .eq('technician_id', technicianId)
    .order('starts_on', { ascending: false });
  if (error) throw error;
  return data;
}

export async function addScheduleException(input: {
  technician_id: string;
  starts_on: string;
  ends_on: string;
  note: string | null;
}) {
  const { error } = await supabase.from('technician_schedule_exceptions').insert(input);
  if (error) throw error;
}

export async function deleteScheduleException(id: string) {
  const { error } = await supabase.from('technician_schedule_exceptions').delete().eq('id', id);
  if (error) throw error;
}

export async function setTechnicianActive(technicianId: string, isActive: boolean) {
  const { error } = await supabase.from('technicians').update({ is_active: isActive }).eq('id', technicianId);
  if (error) throw error;
}

export async function setTechnicianPin(technicianId: string, pin: string) {
  const { error } = await supabase.rpc('set_technician_pin', { p_technician_id: technicianId, p_pin: pin });
  if (error) throw error;
}

export async function clearTechnicianPin(technicianId: string) {
  const { error } = await supabase.rpc('clear_technician_pin', { p_technician_id: technicianId });
  if (error) throw error;
}

export async function fetchRestReferenceMonday(): Promise<string | null> {
  const { data, error } = await supabase.from('app_settings').select('rest_reference_monday').single();
  if (error) throw error;
  return data.rest_reference_monday;
}

export async function updateRestReferenceMonday(date: string | null) {
  const { error } = await supabase
    .from('app_settings')
    .update({ rest_reference_monday: date })
    .eq('id', true);
  if (error) throw error;
}
